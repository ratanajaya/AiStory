'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArcBeatCheck, ArcDraft, ArcPlanContent, Book, LlmConfig, StorySegment, Template } from '@/types';
import type { BookUIModel } from '@/types/extendedTypes';
import type { StatusBarProps } from '@/app/book/_components/StatusBar';
import { useFetcher } from '@/components/FetcherProvider';
import { useAlert } from '@/components/AlertBox';
import { streamAiRequest, AiStreamError } from '@/lib/aiStreamClient';
import { formatErrorDetail } from '@/lib/errorClient';
import { createNarrationRequest } from '@/lib/narrationRequest';
import { buildDraftBook, nextPendingBeatIndex } from '@/lib/storyArc';

export interface ArcLiveBeat {
  beatId: string;
  content: string;
  narrationModel: LlmConfig | null;
}

export type ArcBusy = 'planning' | 'saving' | 'accepting' | null;

type BeatAction = Record<string, unknown> & { action: string };
type RequestResult<T> = { ok: true; value: T } | { ok: false; message: string };
type CheckResponse = ArcBeatCheck & { draft: ArcDraft };
type WriteResult = { ok: boolean; aborted: boolean; reason?: string };

const checkStatusText = (position: number, check: ArcBeatCheck) => {
  if (check.verdict === 'on_track') return `Arc segment ${position} is on track`;
  if (check.verdict === 'drift') return check.adjusted
    ? `Arc segment ${position} drifted; the segments after it were adjusted`
    : `Arc segment ${position} drifted from the plan`;
  return `Arc segment ${position} is off track`;
};

/**
 * Runs an arc draft: plans it, narrates each pending beat through the
 * unchanged narration request (against the book plus the draft's earlier
 * beats), persists every version through the beat route, and accepts or
 * discards the draft. Mutations are serialized so each one carries the
 * revision the previous one returned.
 */
export default function useArcDraft(options: {
  ready: boolean;
  book: BookUIModel;
  template: Template | null;
  onStatusChange: (status: StatusBarProps) => void;
  onCommitted: (segments: StorySegment[]) => void;
}) {
  const { fetcher } = useFetcher();
  const { showAlert } = useAlert();
  const { book, template, onStatusChange, onCommitted } = options;
  const bookId = book.bookId;

  const [draft, setDraftState] = useState<ArcDraft | null>(null);
  const [live, setLive] = useState<ArcLiveBeat | null>(null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState<ArcBusy>(null);

  const draftRef = useRef<ArcDraft | null>(null);
  const bookRef = useRef<Book>(book);
  const templateRef = useRef<Template | null>(template);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const runningRef = useRef(false);
  const pauseRequested = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const hydrated = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    bookRef.current = book;
    templateRef.current = template;
  }, [book, template]);

  const setDraft = useCallback((next: ArcDraft | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);

  const reloadDraft = useCallback(async () => {
    try {
      const stored = await fetcher<Book>(`/api/books/${bookId}`, { silent: true });
      setDraft(stored.arcDraft ?? null);
    } catch {
      // Keep the current state; the user can reload the page.
    }
  }, [bookId, fetcher, setDraft]);

  // Serialize every draft request so it is sent with the latest revision.
  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(task, task);
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  const send = useCallback(async <T,>(url: string, init: { method: string; body?: unknown; errorMessage?: string; silent?: boolean }): Promise<RequestResult<T>> => {
    try {
      return {
        ok: true,
        value: await fetcher<T>(url, {
          method: init.method,
          headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          errorMessage: init.errorMessage,
          silent: init.silent,
        }),
      };
    } catch (error) {
      if ((error as { statusCode?: number })?.statusCode === 409) await reloadDraft();
      return { ok: false, message: error instanceof Error ? error.message : 'Request failed' };
    }
  }, [fetcher, reloadDraft]);

  const request = useCallback(async <T,>(url: string, init: Parameters<typeof send>[1]): Promise<T | null> => {
    const result = await send<T>(url, init);
    return result.ok ? result.value : null;
  }, [send]);

  const draftMutation = useCallback((path: string, method: string, body: Record<string, unknown>, errorMessage: string, silent = false) =>
    enqueue(async () => {
      const current = draftRef.current;
      if (!current) return null;
      const saved = await request<ArcDraft>(`/api/books/${bookId}/arc${path}`, {
        method,
        body: { draftId: current.id, revision: current.revision, ...body },
        errorMessage,
        silent,
      });
      if (saved) setDraft(saved);
      return saved;
    }), [bookId, enqueue, request, setDraft]);

  const patchBeat = useCallback((beatId: string, body: BeatAction, silent = false) =>
    draftMutation(`/beats/${encodeURIComponent(beatId)}`, 'PATCH', body, 'Failed to update the arc segment', silent), [draftMutation]);

  const patchDraft = useCallback((body: BeatAction, silent = false) =>
    draftMutation('', 'PATCH', body, 'Failed to update the arc draft', silent), [draftMutation]);

  // A draft found mid-write after a reload lost its stream: reopen it paused.
  useEffect(() => {
    if (!options.ready || !bookId || hydrated.current) return;
    hydrated.current = true;
    const initial = book.arcDraft ?? null;
    setDraft(initial);
    if (initial && (initial.status === 'writing' || initial.plan.beats.some((beat) => beat.status === 'writing'))) {
      void patchDraft({ action: 'pause', reason: 'Writing stopped when the page was closed.' }, true);
    }
  }, [options.ready, bookId, book.arcDraft, patchDraft, setDraft]);

  /** Streams one beat and saves it as a new version. Returns false when it did not finish. */
  const writeBeat = useCallback(async (beatId: string, restore: 'pending' | 'written'): Promise<WriteResult> => {
    if (!mounted.current || pauseRequested.current) return { ok: false, aborted: true };
    const activeTemplate = templateRef.current;
    if (!activeTemplate) return { ok: false, aborted: false, reason: 'The template is not loaded.' };
    const started = await patchBeat(beatId, { action: 'start' });
    const index = started?.plan.beats.findIndex((beat) => beat.id === beatId) ?? -1;
    if (!started || index < 0) return { ok: false, aborted: false, reason: 'The segment could not be started.' };
    const beat = started.plan.beats[index];

    // Navigation or Pause may happen while the start request is in flight.
    if (!mounted.current || pauseRequested.current) {
      await patchBeat(beatId, { action: 'abort', restore }, true);
      return { ok: false, aborted: true };
    }

    const controller = new AbortController();
    abortRef.current = controller;
    let narrationModel: LlmConfig | null = null;
    setLive({ beatId, content: '', narrationModel: null });
    onStatusChange({ loading: true, text: `Writing arc segment ${index + 1} of ${started.plan.beats.length}...` });

    try {
      const narrationRequest = createNarrationRequest(
        activeTemplate,
        buildDraftBook(bookRef.current, started, index),
        beat.direction,
        null,
        'outline',
      );
      const content = await streamAiRequest({
        ...narrationRequest,
        logContext: narrationRequest.logContext && { ...narrationRequest.logContext, feature: 'Story arc narration' },
      }, {
        signal: controller.signal,
        onModel: (model) => {
          narrationModel = model;
          setLive((previous) => previous?.beatId === beatId ? { ...previous, narrationModel: model } : previous);
        },
        onChunk: (chunk) => {
          setLive((previous) => previous?.beatId === beatId ? { ...previous, content: previous.content + chunk } : previous);
        },
      });
      abortRef.current = null;
      const saved = await patchBeat(beatId, { action: 'addVersion', content, narrationModel });
      if (!saved) {
        await patchBeat(beatId, { action: 'abort', restore }, true);
        return { ok: false, aborted: false, reason: 'The written segment could not be saved.' };
      }
      onStatusChange({ loading: false, text: `Arc segment ${index + 1} written` });
      return { ok: true, aborted: false };
    } catch (error) {
      const aborted = controller.signal.aborted;
      if (!aborted) {
        const envelope = error instanceof AiStreamError ? error.envelope : undefined;
        showAlert(error instanceof Error ? error.message : 'AI request failed', { type: 'error', detail: formatErrorDetail(envelope) });
      }
      onStatusChange({ loading: false, text: aborted ? 'Arc writing paused' : 'Arc writing stopped after an error' });
      await patchBeat(beatId, { action: 'abort', restore }, true);
      return {
        ok: false,
        aborted,
        reason: aborted ? undefined : `Segment ${index + 1} failed: ${error instanceof Error ? error.message : 'AI request failed'}`,
      };
    } finally {
      abortRef.current = null;
      setLive(null);
    }
  }, [onStatusChange, patchBeat, showAlert]);

  /**
   * Checks the beat's selected version. The server reads the prose from the
   * stored draft and may revise the unwritten beats after it. Pause does not
   * abort a check, because its result carries the next revision; the runner
   * stops once it returns.
   */
  const checkBeat = useCallback((beatId: string) => enqueue(async (): Promise<RequestResult<ArcBeatCheck>> => {
    if (!mounted.current) return { ok: false, message: 'Arc writing stopped when the page was closed.' };
    const current = draftRef.current;
    const index = current?.plan.beats.findIndex((beat) => beat.id === beatId) ?? -1;
    if (!current || index < 0) return { ok: false, message: 'The segment is no longer in the draft.' };
    onStatusChange({ loading: true, text: `Checking arc segment ${index + 1} of ${current.plan.beats.length}...` });
    const result = await send<CheckResponse>(`/api/books/${bookId}/arc/checkpoint`, {
      method: 'POST',
      body: { draftId: current.id, revision: current.revision, beatId, versionIndex: current.plan.beats[index].selectedVersion },
      errorMessage: 'The continuity check failed',
    });
    window.dispatchEvent(new Event('aistory:usage'));
    if (!result.ok) {
      onStatusChange({ loading: false, text: 'Continuity check failed' });
      return result;
    }
    const { draft: saved, ...check } = result.value;
    setDraft(saved);
    onStatusChange({ loading: false, text: checkStatusText(index + 1, check) });
    return { ok: true, value: check };
  }), [bookId, enqueue, onStatusChange, send, setDraft]);

  /**
   * Writes a beat and, with checks on, checks it. An off-track beat is
   * written once more automatically; if it is still off track, both versions
   * are kept and the result asks the caller to stop.
   */
  const writeChecked = useCallback(async (beatId: string, restore: 'pending' | 'written'): Promise<WriteResult> => {
    let result = await writeBeat(beatId, restore);
    for (let attempt = 0; result.ok && draftRef.current?.checks; attempt++) {
      // A completed save may finish after navigation; do not start a new AI call.
      if (!mounted.current) return { ok: false, aborted: true };
      const position = (draftRef.current?.plan.beats.findIndex((beat) => beat.id === beatId) ?? -1) + 1;
      const checked = await checkBeat(beatId);
      if (!checked.ok) {
        return { ok: false, aborted: false, reason: `Segment ${position} was written, but its continuity check failed: ${checked.message}` };
      }
      if (checked.value.verdict !== 'off_track') break;
      if (attempt > 0) {
        return { ok: false, aborted: false, reason: `Segment ${position} is still off track after a retry. Both versions are kept; see the issues on its card.` };
      }
      if (pauseRequested.current) return { ok: false, aborted: true };
      result = await writeBeat(beatId, 'written');
    }
    return result;
  }, [checkBeat, writeBeat]);

  const withRunner = useCallback(async (task: () => Promise<void>) => {
    if (!mounted.current || runningRef.current) return;
    runningRef.current = true;
    pauseRequested.current = false;
    setRunning(true);
    try {
      await task();
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, []);

  /** Writes pending beats in order until none remain, the user pauses, or a beat fails. */
  const runQueue = useCallback(() => withRunner(async () => {
    while (!pauseRequested.current) {
      const current = draftRef.current;
      const index = current ? nextPendingBeatIndex(current.plan) : -1;
      if (!current || index < 0) return;
      const result = await writeChecked(current.plan.beats[index].id, 'pending');
      if (!result.ok) {
        await patchDraft({ action: 'pause', reason: result.reason ?? null }, true);
        return;
      }
    }
    await patchDraft({ action: 'pause', reason: null }, true);
    onStatusChange({ loading: false, text: 'Arc writing paused' });
  }), [onStatusChange, patchDraft, withRunner, writeChecked]);

  const start = useCallback(async () => {
    if (runningRef.current) return;
    const resumed = await patchDraft({ action: 'resume' });
    if (resumed) await runQueue();
  }, [patchDraft, runQueue]);

  const pause = useCallback(() => {
    pauseRequested.current = true;
    abortRef.current?.abort();
  }, []);

  const tryAgain = useCallback((beatId: string) => withRunner(async () => {
    const result = await writeChecked(beatId, 'written');
    if (!result.ok && result.reason) onStatusChange({ loading: false, text: result.reason });
  }), [onStatusChange, withRunner, writeChecked]);

  /** Checks a written beat on request, e.g. one whose automatic check failed. Never retries. */
  const check = useCallback((beatId: string) => withRunner(async () => {
    await checkBeat(beatId);
  }), [checkBeat, withRunner]);

  const rewriteFrom = useCallback(async (beatId: string) => {
    if (runningRef.current) return;
    const updated = await patchDraft({ action: 'rewriteFrom', beatId });
    if (updated) await runQueue();
  }, [patchDraft, runQueue]);

  const withBusy = useCallback(async <T,>(state: Exclude<ArcBusy, null>, task: () => Promise<T>) => {
    setBusy(state);
    try {
      return await task();
    } finally {
      setBusy(null);
    }
  }, []);

  const createPlan = useCallback((prompt: string, checks: boolean) => withBusy('planning', async () => {
    onStatusChange({ loading: true, text: 'Drafting the arc plan...' });
    const created = await enqueue(() => request<ArcDraft>(`/api/books/${bookId}/arc/plan`, {
      method: 'POST', body: { prompt, checks }, errorMessage: 'Failed to draft the arc plan',
    }));
    window.dispatchEvent(new Event('aistory:usage'));
    onStatusChange({ loading: false, text: created ? 'Arc plan drafted' : 'Arc plan failed' });
    if (created) setDraft(created);
    return Boolean(created);
  }), [bookId, enqueue, onStatusChange, request, setDraft, withBusy]);

  const redraft = useCallback((note: string) => withBusy('planning', async () => {
    onStatusChange({ loading: true, text: 'Redrafting the arc plan...' });
    const saved = await draftMutation('/plan', 'POST', { note }, 'Failed to redraft the arc plan');
    window.dispatchEvent(new Event('aistory:usage'));
    onStatusChange({ loading: false, text: saved ? 'Arc plan redrafted' : 'Arc redraft failed' });
    return Boolean(saved);
  }), [draftMutation, onStatusChange, withBusy]);

  /** Rewrites the plan from a beat on, keeping the written beats before it. The new beats are left to review. */
  const replan = useCallback((beatId: string, note: string) => withBusy('planning', async () => {
    onStatusChange({ loading: true, text: 'Replanning the arc...' });
    const saved = await draftMutation('/plan', 'POST', { fromBeatId: beatId, note }, 'Failed to replan the arc');
    window.dispatchEvent(new Event('aistory:usage'));
    onStatusChange({ loading: false, text: saved ? 'Arc replanned' : 'Arc replan failed' });
    return Boolean(saved);
  }), [draftMutation, onStatusChange, withBusy]);

  const savePlan = useCallback((plan: ArcPlanContent) => withBusy('saving', async () =>
    Boolean(await draftMutation('/plan', 'PUT', { plan }, 'Failed to save the arc plan'))), [draftMutation, withBusy]);

  const setChecks = useCallback((checks: boolean) =>
    patchDraft({ action: 'setChecks', checks }).then(Boolean), [patchDraft]);

  const selectVersion = useCallback((beatId: string, versionIndex: number) =>
    patchBeat(beatId, { action: 'select', versionIndex }).then(Boolean), [patchBeat]);
  const editVersion = useCallback((beatId: string, versionIndex: number, content: string) =>
    patchBeat(beatId, { action: 'editVersion', versionIndex, content }).then(Boolean), [patchBeat]);
  const editDirection = useCallback((beatId: string, direction: string) =>
    patchBeat(beatId, { action: 'editDirection', direction }).then(Boolean), [patchBeat]);
  const keep = useCallback((beatId: string) => patchBeat(beatId, { action: 'keep' }).then(Boolean), [patchBeat]);

  const accept = useCallback((throughBeatId: string | null) => withBusy('accepting', () => enqueue(async () => {
    const current = draftRef.current;
    if (!current) return false;
    const result = await request<{ segments: StorySegment[] }>(`/api/books/${bookId}/arc/commit`, {
      method: 'POST',
      body: { draftId: current.id, revision: current.revision, throughBeatId },
      errorMessage: 'Failed to accept the arc',
    });
    if (!result) return false;
    onCommitted(result.segments);
    setDraft(null);
    onStatusChange({ loading: false, text: `Arc accepted: ${result.segments.length / 2} segments added` });
    return true;
  })), [bookId, enqueue, onCommitted, onStatusChange, request, setDraft, withBusy]);

  const discard = useCallback(() => enqueue(async () => {
    const current = draftRef.current;
    if (!current) return true;
    const result = await request<{ discarded: boolean }>(`/api/books/${bookId}/arc?draftId=${encodeURIComponent(current.id)}`, {
      method: 'DELETE',
      errorMessage: 'Failed to discard the arc draft',
    });
    if (!result) return false;
    setDraft(null);
    onStatusChange({ loading: false, text: 'Arc draft discarded' });
    return true;
  }), [bookId, enqueue, onStatusChange, request, setDraft]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Also stop between requests, when there is no active stream to abort.
      pauseRequested.current = true;
      abortRef.current?.abort();
    };
  }, []);

  return {
    draft,
    live,
    running,
    busy,
    // A paused or finished draft is already saved, so only active work blocks sign-in.
    blocksSignIn: running || busy !== null,
    createPlan,
    redraft,
    replan,
    savePlan,
    setChecks,
    start,
    pause,
    tryAgain,
    check,
    rewriteFrom,
    selectVersion,
    editVersion,
    editDirection,
    keep,
    accept,
    discard,
  };
}

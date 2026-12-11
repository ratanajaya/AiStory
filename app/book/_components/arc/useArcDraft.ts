'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArcDraft, ArcPlanContent, Book, LlmConfig, StorySegment, Template } from '@/types';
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

  const request = useCallback(async <T,>(url: string, init: { method: string; body?: unknown; errorMessage?: string; silent?: boolean }): Promise<T | null> => {
    try {
      return await fetcher<T>(url, {
        method: init.method,
        headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        errorMessage: init.errorMessage,
        silent: init.silent,
      });
    } catch (error) {
      if ((error as { statusCode?: number })?.statusCode === 409) await reloadDraft();
      return null;
    }
  }, [fetcher, reloadDraft]);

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
  const writeBeat = useCallback(async (beatId: string, restore: 'pending' | 'written'): Promise<{ ok: boolean; aborted: boolean; reason?: string }> => {
    const activeTemplate = templateRef.current;
    if (!activeTemplate) return { ok: false, aborted: false, reason: 'The template is not loaded.' };
    const started = await patchBeat(beatId, { action: 'start' });
    const index = started?.plan.beats.findIndex((beat) => beat.id === beatId) ?? -1;
    if (!started || index < 0) return { ok: false, aborted: false, reason: 'The segment could not be started.' };
    const beat = started.plan.beats[index];

    const controller = new AbortController();
    abortRef.current = controller;
    // Pause may have been pressed while the start request was in flight.
    if (pauseRequested.current) controller.abort();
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

  const withRunner = useCallback(async (task: () => Promise<void>) => {
    if (runningRef.current) return;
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
      const result = await writeBeat(current.plan.beats[index].id, 'pending');
      if (!result.ok) {
        await patchDraft({ action: 'pause', reason: result.reason ?? null }, true);
        return;
      }
    }
    await patchDraft({ action: 'pause', reason: null }, true);
    onStatusChange({ loading: false, text: 'Arc writing paused' });
  }), [onStatusChange, patchDraft, withRunner, writeBeat]);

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
    await writeBeat(beatId, 'written');
  }), [withRunner, writeBeat]);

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

  const createPlan = useCallback((prompt: string) => withBusy('planning', async () => {
    onStatusChange({ loading: true, text: 'Drafting the arc plan...' });
    const created = await enqueue(() => request<ArcDraft>(`/api/books/${bookId}/arc/plan`, {
      method: 'POST', body: { prompt }, errorMessage: 'Failed to draft the arc plan',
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

  const savePlan = useCallback((plan: ArcPlanContent) => withBusy('saving', async () =>
    Boolean(await draftMutation('/plan', 'PUT', { plan }, 'Failed to save the arc plan'))), [draftMutation, withBusy]);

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

  useEffect(() => () => abortRef.current?.abort(), []);

  return {
    draft,
    live,
    running,
    busy,
    // A paused or finished draft is already saved, so only active work blocks sign-in.
    blocksSignIn: running || busy !== null,
    createPlan,
    redraft,
    savePlan,
    start,
    pause,
    tryAgain,
    rewriteFrom,
    selectVersion,
    editVersion,
    editDirection,
    keep,
    accept,
    discard,
  };
}

/** @vitest-environment jsdom */

import { StrictMode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ArcCheckVerdict, ArcDraft, Book, Template } from '@/types';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { applyArcBeatAction, applyArcCheck, applyArcDraftAction, parseArcBeatAction, parseArcDraftAction } from '@/lib/storyArc';

const mocks = vi.hoisted(() => ({ fetcher: vi.fn(), stream: vi.fn(), showAlert: vi.fn() }));
vi.mock('@/components/FetcherProvider', () => ({ useFetcher: () => ({ fetcher: mocks.fetcher }) }));
vi.mock('@/components/AlertBox', () => ({ useAlert: () => ({ showAlert: mocks.showAlert }) }));
vi.mock('@/lib/aiStreamClient', () => ({ streamAiRequest: mocks.stream, AiStreamError: class extends Error {} }));
import useArcDraft from './useArcDraft';

const makeDraft = (): ArcDraft => ({
  id: 'd1', revision: 0, status: 'planned', prompt: 'An arc', checks: true,
  anchorSegmentId: null, createdAt: '', updatedAt: '',
  plan: {
    title: 'Arc', destination: '', stopAt: '', ledger: [],
    beats: ['a', 'b'].map((id) => ({
      id, title: id, purpose: '', direction: `Direction ${id}`, stateAfter: [],
      status: 'pending', versions: [], selectedVersion: 0,
    })),
  },
});
const template: Template = {
  templateId: 't1', name: 'Template', storyBackground: 'Background', writingStyle: 'Style', imageUrl: null,
  promptBuilder: {
    narration1: '{currentChapter}', narration2: '{textboxInput}', narrationSystem: 'System',
    enhancer: null, enhancerSystem: null, segmentSummarizer: null, segmentSummarizerSystem: null,
    chapterSummarizer: null, chapterSummarizerSystem: null,
  },
};

type Phase = 'resume' | 'start' | 'save' | 'checkpoint';

function setup(hold?: Phase, verdict: ArcCheckVerdict = 'on_track', draft = makeDraft()) {
  let stored = draft;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reached = vi.fn();
  mocks.fetcher.mockImplementation(async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    let phase: Phase | undefined;
    let response: unknown;
    if (url.endsWith('/checkpoint')) {
      phase = 'checkpoint';
      const checked = applyArcCheck(stored, stored.plan.beats.findIndex((beat) => beat.id === body.beatId), {
        verdict, issues: [], observedState: [], remainingBeats: [],
      });
      stored = { ...checked.draft, revision: stored.revision + 1 };
      response = { ...checked.check, draft: stored };
    } else {
      const beatId = url.split('/beats/')[1];
      const beatAction = parseArcBeatAction(body);
      const draftAction = parseArcDraftAction(body);
      const result = beatId && beatAction
        ? applyArcBeatAction(stored, beatId, beatAction)
        : draftAction ? applyArcDraftAction(stored, draftAction) : null;
      if (!result || !result.ok) throw new Error('Invalid test mutation');
      stored = { ...result.value, revision: stored.revision + 1 };
      response = stored;
      phase = body.action === 'resume' ? 'resume' : body.action === 'start' ? 'start' : body.action === 'addVersion' ? 'save' : undefined;
    }
    if (phase) reached(phase);
    if (hold !== undefined && phase === hold) await gate;
    return response;
  });
  const book: Book = {
    bookId: 'b1', name: null, templateId: 't1', storySegments: [], segmentSummaries: [], chapters: [],
    longTermMemory: createEmptyLongTermMemoryState(), arcDraft: draft,
  };
  const view = renderHook(() => useArcDraft({
    ready: true, book, template, onCommitted: vi.fn(), onStatusChange: vi.fn(),
  }), { wrapper: StrictMode });
  return { ...view, release, reached, stored: () => stored };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.stream.mockResolvedValue('Completed prose');
});
afterEach(cleanup);

it.each<Phase>(['resume', 'start', 'save', 'checkpoint'])('stops new AI calls after unmount during %s', async (phase) => {
  const view = setup(phase);
  let running!: Promise<void>;
  act(() => { running = view.result.current.start(); });
  await waitFor(() => expect(view.reached).toHaveBeenCalledWith(phase));
  const streamCalls = mocks.stream.mock.calls.length;
  const checkCalls = view.reached.mock.calls.filter(([step]) => step === 'checkpoint').length;
  view.unmount();
  await act(async () => {
    view.release();
    await running;
  });
  expect(mocks.stream).toHaveBeenCalledTimes(streamCalls);
  expect(view.reached.mock.calls.filter(([step]) => step === 'checkpoint')).toHaveLength(checkCalls);
  if (phase === 'save' || phase === 'checkpoint') {
    expect(view.stored().plan.beats[0].versions[0].content).toBe('Completed prose');
    expect(view.stored().status).toBe('paused');
  }
});

it('does not automatically retry an off-track beat after unmount during its check', async () => {
  const view = setup('checkpoint', 'off_track');
  let running!: Promise<void>;
  act(() => { running = view.result.current.start(); });
  await waitFor(() => expect(view.reached).toHaveBeenCalledWith('checkpoint'));
  view.unmount();
  await act(async () => {
    view.release();
    await running;
  });
  expect(mocks.stream).toHaveBeenCalledTimes(1);
  expect(view.stored().status).toBe('paused');
});

it('aborts the active narration stream on unmount', async () => {
  let signal: AbortSignal | undefined;
  mocks.stream.mockImplementation((_request, handlers) => {
    signal = handlers.signal;
    return new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  });
  const view = setup();
  let running!: Promise<void>;
  act(() => { running = view.result.current.start(); });
  await waitFor(() => expect(signal).toBeDefined());
  view.unmount();
  await act(async () => { await running; });
  expect(signal!.aborted).toBe(true);
  expect(mocks.stream).toHaveBeenCalledTimes(1);
  expect(view.reached).not.toHaveBeenCalledWith('checkpoint');
  expect(view.stored().plan.beats[0].status).toBe('pending');
  expect(mocks.showAlert).not.toHaveBeenCalled();
});

it('continues the normal queue through both beats under StrictMode', async () => {
  const view = setup();
  await act(() => view.result.current.start());
  expect(mocks.stream).toHaveBeenCalledTimes(2);
  expect(view.reached.mock.calls.filter(([step]) => step === 'checkpoint')).toHaveLength(2);
  expect(view.stored().status).toBe('ready');
});

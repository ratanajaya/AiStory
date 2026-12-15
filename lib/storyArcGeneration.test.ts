import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArcBeat, ArcDraft, Book, Template } from '@/types';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { normalizeArcPlan } from '@/lib/storyArc';

const mocks = vi.hoisted(() => ({ chatObjectFull: vi.fn(), reserveTrial: vi.fn(), trialFunded: true }));
vi.mock('@/lib/trial', () => ({ reserveTrial: mocks.reserveTrial }));
vi.mock('@/lib/aiEndpointDynamic', () => ({
  getDynamicAiEndpoint: vi.fn(async () => ({
    endpoint: { chatObjectFull: mocks.chatObjectFull },
    trialFunded: mocks.trialFunded,
    generationProfiles: { storyArc: { temperature: null, maxOutputTokens: 4096, timeoutMs: 120000, maxRetries: 1 } },
  })),
}));
import { ArcGenerationError, checkArcBeat, planArc } from './storyArcGeneration';

const template = {
  templateId: 't', name: 'T', storyBackground: 'Desert.', writingStyle: 'Do not invent names.', imageUrl: null,
  promptBuilder: { narration1: 'STORY {currentChapter}', narration2: '{textboxInput}', narrationSystem: '' },
} as unknown as Template;
const book: Book = {
  bookId: 'b', name: null, templateId: 't', segmentSummaries: [], chapters: [], longTermMemory: createEmptyLongTermMemoryState(),
  storySegments: [{ id: '1', day: 0, role: 'assistant', content: 'Robert counted his men.' }],
};
const plan = (finalRiders: string) => ({
  title: 'Hunt', destination: 'd', stopAt: 's', plannerNote: '',
  ledger: [{ id: 'riders', label: 'riders', start: '20', target: '5' }],
  beats: [
    { id: 'muster', title: 'Muster', purpose: 'setup', direction: 'Robert gathers twenty men.', stateAfter: [{ ledgerId: 'riders', value: '20' }] },
    { id: 'end', title: 'Glanton', purpose: 'arrival', direction: 'Five riders find Glanton.', stateAfter: [{ ledgerId: 'riders', value: finalRiders }] },
  ],
});
const request = new Request('http://localhost/api/books/b/arc/plan', { method: 'POST' });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.trialFunded = true;
  mocks.reserveTrial.mockResolvedValue({ ok: true });
});

it('retries once with the validation errors and reserves a trial unit per call', async () => {
  mocks.chatObjectFull.mockResolvedValueOnce(plan('6')).mockResolvedValueOnce(plan('5'));
  const result = await planArc({ book, template, prompt: 'Hunt Glanton', request });

  expect(result.beats.map((beat) => [beat.id, beat.status])).toEqual([['muster', 'pending'], ['end', 'pending']]);
  expect(mocks.reserveTrial).toHaveBeenCalledTimes(2);
  const [system, firstMessages, profile, , output] = mocks.chatObjectFull.mock.calls[0];
  expect(system).toContain('You plan a multi-segment story arc');
  expect(firstMessages[0].content).toContain('Robert counted his men.');
  expect(firstMessages[0].content).toContain('<writing_style>\nDo not invent names.');
  expect(profile.maxOutputTokens).toBe(4096);
  expect(output).toEqual({ name: 'story_arc_plan', description: expect.any(String) });
  const retryMessages = mocks.chatObjectFull.mock.calls[1][1];
  expect(retryMessages.at(-1).content).toContain('riders = "6", but the target is "5"');
});

it('fails after the retry is still invalid, and does not call the AI when the trial is exhausted', async () => {
  mocks.chatObjectFull.mockResolvedValue(plan('6'));
  await expect(planArc({ book, template, prompt: 'p', request })).rejects.toMatchObject({ status: 502 });
  expect(mocks.chatObjectFull).toHaveBeenCalledTimes(2);

  vi.clearAllMocks();
  mocks.reserveTrial.mockResolvedValue({ ok: false, status: 429, message: 'Free trial exhausted.' });
  await expect(planArc({ book, template, prompt: 'p', request })).rejects.toEqual(new ArcGenerationError('Free trial exhausted.', 429));
  expect(mocks.chatObjectFull).not.toHaveBeenCalled();
});

it('does not reserve trial units for personal keys', async () => {
  mocks.trialFunded = false;
  mocks.chatObjectFull.mockResolvedValue(plan('5'));
  await planArc({ book, template, prompt: 'p', request });
  expect(mocks.reserveTrial).not.toHaveBeenCalled();
});

const writtenBeat = (beat: ArcBeat, prose: string, observed?: string): ArcBeat => ({
  ...beat, status: 'written', selectedVersion: 0,
  versions: [{
    content: prose, narrationModel: null,
    check: observed ? { verdict: 'drift', issues: [], observedState: [{ ledgerId: 'riders', value: observed }], adjusted: true } : null,
  }],
});

it('replans after the written beats from their observed state, and retries a plan that renames the ledger', async () => {
  const [muster, end] = normalizeArcPlan(plan('5')).beats;
  const currentPlan = { ...normalizeArcPlan(plan('5')), beats: [writtenBeat(muster, 'Eighteen rode out.', '18'), end] };
  const replanned = (ledgerId: string) => ({
    ...plan('5'),
    ledger: [{ id: ledgerId, label: 'riders', start: '20', target: '5' }],
    beats: [{ id: 'muster', title: 'Glanton', purpose: '', direction: 'Five find Glanton.', stateAfter: [{ ledgerId, value: '5' }] }],
  });
  mocks.chatObjectFull.mockResolvedValueOnce(replanned('men')).mockResolvedValueOnce(replanned('riders'));

  const result = await planArc({ book, template, prompt: 'Hunt Glanton', currentPlan, fromBeatIndex: 1, note: null, request });

  expect(result.beats[0]).toBe(currentPlan.beats[0]);
  expect(result.beats.map((beat) => [beat.id, beat.status])).toEqual([['muster', 'written'], ['beat-n1', 'pending']]);
  const firstRequest = mocks.chatObjectFull.mock.calls[0][1][0].content;
  expect(firstRequest).toContain('Eighteen rode out.');
  expect(firstRequest).toContain('<start_state>[{"ledgerId":"riders","value":"18"}]</start_state>');
  expect(firstRequest).not.toContain('Robert gathers twenty men.');
  expect(mocks.chatObjectFull.mock.calls[1][1].at(-1).content).toContain('must keep exactly these ids');
});

describe('checkArcBeat', () => {
  const [muster, end] = normalizeArcPlan(plan('5')).beats;
  const draft: ArcDraft = {
    id: 'd', revision: 1, status: 'paused', prompt: 'p', checks: true, anchorSegmentId: '1', pausedReason: null, createdAt: '', updatedAt: '',
    plan: { ...normalizeArcPlan(plan('5')), beats: [writtenBeat(muster, 'Twenty rode out at dusk.'), end] },
  };

  it('checks the stored prose with the narrator\'s context and reserves one trial unit', async () => {
    mocks.chatObjectFull.mockResolvedValue({ verdict: 'on_track', issues: [], observedState: [{ ledgerId: 'riders', value: '20' }], remainingBeats: [] });
    const result = await checkArcBeat({ book, template, draft, beatIndex: 0, request });

    expect(result).toEqual({ verdict: 'on_track', issues: [], observedState: [{ ledgerId: 'riders', value: '20' }], remainingBeats: [] });
    expect(mocks.reserveTrial).toHaveBeenCalledExactlyOnceWith(request, 'text', 1);
    const [system, messages, , , output] = mocks.chatObjectFull.mock.calls[0];
    expect(system).toContain('You check one newly written segment');
    expect(output.name).toBe('story_arc_check');
    const content = messages[0].content;
    expect(content).toContain('Robert counted his men.');
    expect(content).toContain('<candidate_prose>\nTwenty rode out at dusk.\n</candidate_prose>');
    expect(content).toContain('<remaining_beats>[{"id":"end"');

    vi.clearAllMocks();
    mocks.reserveTrial.mockResolvedValue({ ok: false, status: 429, message: 'Free trial exhausted.' });
    await expect(checkArcBeat({ book, template, draft, beatIndex: 0, request })).rejects.toMatchObject({ status: 429 });
    expect(mocks.chatObjectFull).not.toHaveBeenCalled();
  });
});

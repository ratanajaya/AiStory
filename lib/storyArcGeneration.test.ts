import { beforeEach, expect, it, vi } from 'vitest';
import type { Book, Template } from '@/types';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';

const mocks = vi.hoisted(() => ({ chatObjectFull: vi.fn(), reserveTrial: vi.fn(), trialFunded: true }));
vi.mock('@/lib/trial', () => ({ reserveTrial: mocks.reserveTrial }));
vi.mock('@/lib/aiEndpointDynamic', () => ({
  getDynamicAiEndpoint: vi.fn(async () => ({
    endpoint: { chatObjectFull: mocks.chatObjectFull },
    trialFunded: mocks.trialFunded,
    generationProfiles: { storyArc: { temperature: null, maxOutputTokens: 4096, timeoutMs: 120000, maxRetries: 1 } },
  })),
}));
import { ArcGenerationError, planArc } from './storyArcGeneration';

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

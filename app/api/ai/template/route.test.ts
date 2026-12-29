import { beforeEach, expect, it, vi } from 'vitest';
import { getDefaultGenerationProfiles } from '@/lib/generationProfiles';
import { createBookMemoryFromTemplate } from '@/lib/templateMemory';
import { createStarterSegments } from '@/lib/starterOutline';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  actor: vi.fn(), endpoint: vi.fn(), generate: vi.fn(), reserve: vi.fn(), sameOrigin: vi.fn(),
}));
vi.mock('@/lib/guest', () => ({ getActor: mocks.actor, sameOrigin: mocks.sameOrigin }));
vi.mock('@/lib/aiEndpointDynamic', () => ({ getDynamicAiEndpoint: mocks.endpoint }));
vi.mock('@/lib/trial', () => ({ reserveTrial: mocks.reserve }));

const idea = 'A bakery with a secret';
const story = { name: 'Late Bread', storyBackground: 'Mara bakes at midnight.', writingStyle: 'Use close third person.' };
const characters = [{ name: 'Mara', traits: [{ key: 'speechStyle', value: 'Speaks in riddles' }] }];
const starterOutline = 'Mara opens the shop.\nAn old rival arrives.';
const settings = {
  endpoint: { chatObjectFull: mocks.generate }, generationProfiles: getDefaultGenerationProfiles(), trialFunded: true,
};
const generate = (body: object) => POST(new Request('http://localhost/api/ai/template', {
  method: 'POST', body: JSON.stringify(body),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.sameOrigin.mockReturnValue(true);
  mocks.actor.mockResolvedValue({ kind: 'guest' });
  mocks.endpoint.mockResolvedValue(settings);
  mocks.reserve.mockResolvedValue({ ok: true });
});

it.each([[false, false], [true, false], [false, true], [true, true]])(
  'generates one trial draft with memory %s and starter outline %s', async (includeMemory, includeStarterOutline) => {
    mocks.generate.mockResolvedValue({ ...story, characters, starterOutline, isPublic: true, promptBuilder: {} });
    const response = await generate({ idea, includeMemory, includeStarterOutline });
    expect(response.status).toBe(200);
    const draft = await response.json();
    expect(mocks.reserve).toHaveBeenCalledExactlyOnceWith(expect.any(Request), 'text', 1);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    const [, messages, profile, schema] = mocks.generate.mock.calls[0];
    expect(messages).toEqual([{ role: 'user', content: idea }]);
    expect(profile).toBe(settings.generationProfiles.templateGenerator);
    expect(schema.required.includes('characters')).toBe(includeMemory);
    expect(schema.required.includes('starterOutline')).toBe(includeStarterOutline);
    expect(draft).toEqual({
      ...story,
      ...(includeMemory && { longTermMemory: expect.any(Object) }),
      ...(includeStarterOutline && { starterOutline }),
    });
    if (includeMemory) {
      const memory = createBookMemoryFromTemplate({ content: draft.longTermMemory });
      expect(Object.values(memory.content.entries)).toEqual([
        { category: 'character', title: 'Mara', attributes: { speechStyle: 'Speaks in riddles' } },
      ]);
    }
    expect(createStarterSegments(draft.starterOutline)).toEqual(includeStarterOutline
      ? [expect.objectContaining({ role: 'user', content: starterOutline })] : []);
  },
);

it('rejects cross-origin, unauthenticated and invalid requests before resolving credentials or charging', async () => {
  mocks.sameOrigin.mockReturnValueOnce(false);
  expect((await generate({ idea })).status).toBe(403);
  mocks.actor.mockResolvedValueOnce(null);
  expect((await generate({ idea })).status).toBe(401);
  for (const body of [{ idea: '   ' }, { idea, includeMemory: 'yes' }, { idea, includeStarterOutline: 0 }]) {
    expect((await generate(body)).status).toBe(400);
  }
  expect(mocks.endpoint).not.toHaveBeenCalled();
  expect(mocks.reserve).not.toHaveBeenCalled();
});

it('stops when the trial is exhausted and skips reservations with personal funding', async () => {
  mocks.reserve.mockResolvedValue({ ok: false, status: 429, message: 'Trial exhausted' });
  expect((await generate({ idea })).status).toBe(429);
  expect(mocks.generate).not.toHaveBeenCalled();
  mocks.actor.mockResolvedValue({ kind: 'user' });
  mocks.endpoint.mockResolvedValue({ ...settings, trialFunded: false });
  mocks.generate.mockResolvedValue(story);
  expect((await generate({ idea: 'A quiet, first-person bakery mystery set in Lisbon in 1927.' })).status).toBe(200);
  expect(mocks.reserve).toHaveBeenCalledTimes(1);
});

it.each([
  { name: ' ' }, { writingStyle: null }, { starterOutline: '  ' }, { characters: [] },
  { characters: [{ name: 'Mara', traits: [{ key: 'relationship', value: 'sister' }] }] },
  { characters: [{ name: 'Mara', traits: [{ key: 'abilities', value: 'a'.repeat(33000) }] }] },
])('rejects unusable requested fields without retrying a trial request (%#)', async invalid => {
  mocks.generate.mockResolvedValue({ ...story, starterOutline, characters, ...invalid });
  expect((await generate({ idea, includeMemory: true, includeStarterOutline: true })).status).toBe(502);
  expect(mocks.generate).toHaveBeenCalledTimes(1);
  expect(mocks.reserve).toHaveBeenCalledTimes(1);
});

it('keeps raw model failures and request details private', async () => {
  mocks.generate.mockRejectedValue(new Error('secret provider body'));
  const response = await generate({ idea });
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain('secret');
});

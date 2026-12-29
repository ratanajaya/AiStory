import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ actor: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/guest', () => ({ getActor: mocks.actor, sameOrigin: () => true, guardGuestMutation: (handler: unknown) => handler }));
vi.mock('@/lib/mongodb', () => ({ default: vi.fn() }));
vi.mock('@/models', () => ({ TemplateModel: { findOneAndUpdate: mocks.update } }));
import { PUT } from './route';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
const update = (starterOutline: unknown) => PUT(new Request('http://localhost/api/templates/t1', { method: 'PUT',
  body: JSON.stringify({ name: 'Template', storyBackground: 'Background', writingStyle: 'Style', starterOutline, ownerEmail: 'forged' }) }),
  { params: Promise.resolve({ id: 't1' }) });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ kind: 'user', filter: { ownerEmail: 'owner@example.com' }, isAdmin: false });
  mocks.update.mockImplementation(async (_filter, value) => ({ toObject: () => value }));
});
it('persists an updated starter outline within the actor ownership scope', async () => {
  const response = await update('Meet Mara.\nA storm arrives.');
  expect(response.status).toBe(200);
  expect(await response.json()).toHaveProperty('starterOutline', 'Meet Mara.\nA storm arrives.');
  expect(mocks.update.mock.calls[0][0]).toEqual({ templateId: 't1', ownerEmail: 'owner@example.com' });
  expect(mocks.update.mock.calls[0][1]).not.toHaveProperty('ownerEmail');
  expect(mocks.update.mock.calls[0][1]).not.toHaveProperty('promptBuilder');
});
it('updates only prompts for the owner without resetting admin visibility or template details', async () => {
  mocks.actor.mockResolvedValue({ kind: 'user', filter: { ownerEmail: 'admin@example.com' }, isAdmin: true });
  const save = (body: object) => PUT(new Request('http://localhost/api/templates/t1', {
    method: 'PUT', body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: 't1' }) });
  const promptBuilder = { narration2: 'Tell {TextboxInput}' };
  expect((await save({ promptBuilder })).status).toBe(200);
  expect(mocks.update.mock.calls[0][0]).toEqual({ templateId: 't1', ownerEmail: 'admin@example.com' });
  expect(mocks.update.mock.calls[0][1]).toEqual({ promptBuilder: expect.objectContaining(promptBuilder) });
  expect((await save({ promptBuilder, name: 'Missing required fields' })).status).toBe(400);
  expect((await save({ promptBuilder: { narration2: false } })).status).toBe(400);
  expect(mocks.update).toHaveBeenCalledTimes(1);
});
it('allows clearing the starter outline', async () => {
  const response = await update('  \n ');
  expect(await response.json()).toHaveProperty('starterOutline', '');
});
it('rejects invalid outlines before updating', async () => {
  expect((await update({})).status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();
});

it('rejects malformed creative prompts before updating the template', async () => {
  const response = await PUT(new Request('http://localhost/api/templates/t1', { method: 'PUT', body: JSON.stringify({
    name: 'Template', storyBackground: 'Background', writingStyle: 'Style', promptBuilder: { narrationStartEndRequest: false },
  }) }), { params: Promise.resolve({ id: 't1' }) });
  expect(response.status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();
});

it('updates and explicitly clears memory while preserving it for older clients that omit the field', async () => {
  const save = (memory: object) => PUT(new Request('http://localhost/api/templates/t1', { method: 'PUT', body: JSON.stringify({
    name: 'Template', storyBackground: 'Background', writingStyle: 'Style', ...memory,
  }) }), { params: Promise.resolve({ id: 't1' }) });
  const longTermMemory = { ...createEmptyLongTermMemoryState(), content: { schemaVersion: 1, entries: {
    mara: { category: 'character', title: 'Mara', attributes: { role: 'Captain' } },
  } } };
  expect((await save({ longTermMemory })).status).toBe(200);
  expect(mocks.update.mock.calls.at(-1)![1].longTermMemory).toEqual(longTermMemory);
  expect((await save({ longTermMemory: null })).status).toBe(200);
  expect(mocks.update.mock.calls.at(-1)![1].longTermMemory).toBeNull();
  expect((await save({})).status).toBe(200);
  expect(mocks.update.mock.calls.at(-1)![1]).not.toHaveProperty('longTermMemory');
  mocks.update.mockClear();
  expect((await save({ longTermMemory: { content: { schemaVersion: 2, entries: {} } } })).status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();
});

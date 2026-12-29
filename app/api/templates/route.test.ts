import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ actor: vi.fn(), create: vi.fn(), countDocuments: vi.fn(), connect: vi.fn(), workspace: vi.fn(), find: vi.fn() }));
vi.mock('@/lib/guest', () => ({
  getActor: mocks.actor,
  getOrCreateActor: mocks.actor,
  getGuestWorkspace: mocks.workspace,
  sameOrigin: () => true,
  guardGuestMutation: (handler: unknown) => handler,
}));
vi.mock('@/lib/mongodb', () => ({ default: mocks.connect }));
vi.mock('@/models', () => ({ TemplateModel: { find: mocks.find, create: mocks.create, countDocuments: mocks.countDocuments } }));

import { GET, POST } from './route';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';

const body = { name: 'A story', storyBackground: 'A quiet city', writingStyle: 'Plain', promptBuilder: {} };
const request = (value: object) => new Request('http://localhost/api/templates', { method: 'POST', body: JSON.stringify(value) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue({ kind: 'user', isAdmin: false, filter: { ownerEmail: 'member@example.com' } });
  mocks.create.mockImplementation(async (value) => ({ toObject: () => value }));
});

describe('template publishing', () => {
  it('rejects a non-admin publication attempt before writing', async () => {
    const response = await POST(request({ ...body, isPublic: true }));
    expect(response.status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('allows an admin to publish only a template owned by that admin', async () => {
    mocks.actor.mockResolvedValue({ kind: 'user', isAdmin: true, filter: { ownerEmail: 'admin@example.com' } });
    const response = await POST(request({ ...body, ownerEmail: 'other@example.com', guestId: 'forged', isPublic: true }));
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ ownerEmail: 'admin@example.com', isPublic: true }));
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty('guestId');
  });
});

it('persists the optional starter outline on template creation', async () => {
  const starterOutline = 'Meet Mara.\nA storm arrives.';
  const response = await POST(request({ ...body, starterOutline }));
  expect(response.status).toBe(201);
  expect(await response.json()).toHaveProperty('starterOutline', starterOutline);
});
it('rejects an invalid starter outline before writing', async () => {
  const response = await POST(request({ ...body, starterOutline: 123 }));
  expect(response.status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();
});

it('persists creative prompt overrides while dropping retired fields', async () => {
  const promptBuilder = { narrationStartEndSystem: 'Bridge system', narrationStartEndRequest: '{textboxInput}', outlineIdeaGenerator: 'Legacy' };
  const response = await POST(request({ ...body, promptBuilder }));
  expect(response.status).toBe(201);
  const saved = (await response.json()).promptBuilder;
  expect(saved).toMatchObject({ narrationStartEndSystem: 'Bridge system', narrationStartEndRequest: '{textboxInput}' });
  expect(saved).not.toHaveProperty('outlineIdeaGenerator');
});

it('rejects invalid creative prompts before creating a template', async () => {
  expect((await POST(request({ ...body, promptBuilder: { narrationEventsSystem: 1 } }))).status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();
});

it('persists the book memory state format and rejects malformed content before writing', async () => {
  const longTermMemory = { ...createEmptyLongTermMemoryState(), content: { schemaVersion: 1, entries: {
    mara: { category: 'character', title: 'Mara', attributes: { role: 'Captain' } },
  } } };
  const response = await POST(request({ ...body, longTermMemory }));
  expect(response.status).toBe(201);
  expect(await response.json()).toHaveProperty('longTermMemory', longTermMemory);
  mocks.create.mockClear();
  expect((await POST(request({ ...body, longTermMemory: { content: { schemaVersion: 2, entries: {} } } }))).status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();
});

it.each([undefined, null])('defaults unset template memory %j to null', async longTermMemory => {
  const response = await POST(request({ ...body, longTermMemory }));
  expect(response.status).toBe(201);
  expect(await response.json()).toHaveProperty('longTermMemory', null);
});

it.each([false, true])('lists templates with activeOnly=%s without excluding legacy records', async activeOnly => {
  mocks.find.mockResolvedValue([{ toObject: () => ({ templateId: 't1' }) }]);
  const response = await GET(new Request(`http://localhost/api/templates?activeOnly=${activeOnly}`));
  expect(response.status).toBe(200);
  expect(mocks.find).toHaveBeenCalledWith({ ownerEmail: 'member@example.com', ...(activeOnly ? { isActive: { $ne: false } } : {}) });
});

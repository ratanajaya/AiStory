import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ actor: vi.fn(), findOne: vi.fn(), updateOne: vi.fn(), planArc: vi.fn(), template: vi.fn() }));
vi.mock('@/lib/guest', () => ({ getActor: mocks.actor, guardGuestMutation: (handler: unknown) => handler }));
vi.mock('@/lib/mongodb', () => ({ default: vi.fn() }));
vi.mock('@/models', () => ({ BookModel: { findOne: mocks.findOne, updateOne: mocks.updateOne } }));
vi.mock('@/lib/mergedTemplate', () => ({ getMergedTemplate: mocks.template }));
vi.mock('@/lib/storyArcGeneration', () => ({
  ArcGenerationError: class extends Error {},
  planArc: mocks.planArc,
}));
import { POST } from './route';

const plan = { title: 't', destination: '', stopAt: '', ledger: [], beats: [] };
const storedBook = (arcDraft: unknown) => ({ bookId: 'b1', templateId: 't1', storySegments: [{ id: '9', day: 0, role: 'assistant', content: 'x' }], arcDraft });
const post = (body: unknown) => POST(new Request('http://localhost/api/books/b1/arc/plan', { method: 'POST', body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: 'b1' }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ kind: 'user', filter: { ownerEmail: 'owner@example.com' } });
  mocks.template.mockResolvedValue({ templateId: 't1' });
  mocks.planArc.mockResolvedValue(plan);
  mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
});

it('creates a planned draft anchored at the last segment, only if the book has no draft and has not moved', async () => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(storedBook(null)) });
  const response = await post({ prompt: '  Hunt Glanton  ' });

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 'planned', prompt: 'Hunt Glanton', anchorSegmentId: '9', revision: 0, plan });
  const [filter] = mocks.updateOne.mock.calls[0];
  expect(filter).toMatchObject({ bookId: 'b1', ownerEmail: 'owner@example.com', arcDraft: null });
  expect(JSON.stringify(filter.$expr)).toContain('"9"');
});

it.each([
  ['a draft already exists', { prompt: 'p' }, { id: 'd1', revision: 0, plan: { beats: [] } }],
  ['a segment is being written', { draftId: 'd1', revision: 2, note: 'shorter' },
    { id: 'd1', revision: 2, prompt: 'p', plan: { beats: [{ status: 'writing', versions: [] }] } }],
  ['a segment already has prose', { draftId: 'd1', revision: 2, note: 'shorter' },
    { id: 'd1', revision: 2, prompt: 'p', plan: { beats: [{ status: 'written', versions: [{ content: 'x' }] }] } }],
])('returns 409 before calling the planner when %s', async (_case, body, arcDraft) => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(storedBook(arcDraft)) });
  expect((await post(body)).status).toBe(409);
  expect(mocks.planArc).not.toHaveBeenCalled();
});

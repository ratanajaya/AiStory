import { beforeEach, expect, it, vi } from 'vitest';
import type { ArcBeat, ArcDraft } from '@/types';

const mocks = vi.hoisted(() => ({ actor: vi.fn(), findOne: vi.fn(), updateOne: vi.fn() }));
vi.mock('@/lib/guest', () => ({ getActor: mocks.actor, guardGuestMutation: (handler: unknown) => handler }));
vi.mock('@/lib/mongodb', () => ({ default: vi.fn() }));
vi.mock('@/models', () => ({ BookModel: { findOne: mocks.findOne, updateOne: mocks.updateOne } }));
import { POST } from './route';

const beat = (id: string, prose: string | null): ArcBeat => ({
  id, title: id, purpose: '', direction: `Direction ${id}`, stateAfter: [],
  status: prose ? 'written' : 'pending', selectedVersion: 0,
  versions: prose ? [{ content: prose, narrationModel: null }] : [],
});
const draft = (beats: ArcBeat[]): ArcDraft => ({
  id: 'd1', revision: 4, status: 'paused', prompt: 'p', checks: false, anchorSegmentId: '200',
  plan: { title: 't', destination: '', stopAt: '', ledger: [], beats }, pausedReason: null, createdAt: '', updatedAt: '',
});
const book = (arcDraft: ArcDraft | null, lastId = '200') => ({
  bookId: 'b1', storySegments: [{ id: '100', day: 0, role: 'user', content: 'u' }, { id: lastId, day: 0, role: 'assistant', content: 'a' }], arcDraft,
});
const commit = (body: unknown) => POST(new Request('http://localhost/api/books/b1/arc/commit', { method: 'POST', body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: 'b1' }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ kind: 'guest', filter: { guestId: 'g1' } });
  mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
});

it('appends the stored prose through the chosen beat and removes the draft in one guarded update', async () => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(book(draft([beat('a', 'Prose A'), beat('b', 'Prose B'), beat('c', null)]))) });
  // The client cannot inject prose: only ids and the revision are read from the body.
  const response = await commit({ draftId: 'd1', revision: 4, throughBeatId: 'b', segments: [{ content: 'injected' }] });

  expect(response.status).toBe(200);
  const { segments } = await response.json();
  expect(segments.map((segment: { role: string; content: string }) => [segment.role, segment.content])).toEqual([
    ['user', 'Direction a'], ['assistant', 'Prose A'], ['user', 'Direction b'], ['assistant', 'Prose B'],
  ]);
  expect(mocks.findOne).toHaveBeenCalledWith({ bookId: 'b1', guestId: 'g1' });
  const [filter, update] = mocks.updateOne.mock.calls[0];
  expect(filter).toMatchObject({ bookId: 'b1', guestId: 'g1', 'arcDraft.id': 'd1', 'arcDraft.revision': 4 });
  expect(JSON.stringify(filter.$expr)).toContain('"200"');
  expect(update).toEqual({ $push: { storySegments: { $each: segments } }, $unset: { arcDraft: '' } });
});

it.each([
  ['a stale revision', { draftId: 'd1', revision: 3 }, book(draft([beat('a', 'A')]))],
  ['a story that moved past the anchor', { draftId: 'd1', revision: 4 }, book(draft([beat('a', 'A')]), '300')],
  ['an unwritten beat', { draftId: 'd1', revision: 4 }, book(draft([beat('a', 'A'), beat('b', null)]))],
])('returns 409 without writing for %s', async (_case, body, stored) => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(stored) });
  expect((await commit(body)).status).toBe(409);
  expect(mocks.updateOne).not.toHaveBeenCalled();
});

it('returns 409 when the draft or story changes between the read and the atomic write', async () => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(book(draft([beat('a', 'A')]))) });
  mocks.updateOne.mockResolvedValue({ matchedCount: 0 });
  expect((await commit({ draftId: 'd1', revision: 4 })).status).toBe(409);
});

import { beforeEach, expect, it, vi } from 'vitest';
import type { ArcBeat, ArcDraft } from '@/types';

const mocks = vi.hoisted(() => ({ actor: vi.fn(), findOne: vi.fn(), updateOne: vi.fn(), template: vi.fn(), checkArcBeat: vi.fn() }));
vi.mock('@/lib/guest', () => ({ getActor: mocks.actor, guardGuestMutation: (handler: unknown) => handler }));
vi.mock('@/lib/mongodb', () => ({ default: vi.fn() }));
vi.mock('@/models', () => ({ BookModel: { findOne: mocks.findOne, updateOne: mocks.updateOne } }));
vi.mock('@/lib/mergedTemplate', () => ({ getMergedTemplate: mocks.template }));
vi.mock('@/lib/storyArcGeneration', () => ({
  ArcGenerationError: class extends Error {},
  checkArcBeat: mocks.checkArcBeat,
}));
import { POST } from './route';

const beat = (id: string, prose: string[], status: ArcBeat['status'] = prose.length ? 'written' : 'pending'): ArcBeat => ({
  id, title: id, purpose: '', direction: `Direction ${id}`, stateAfter: [], status,
  selectedVersion: Math.max(0, prose.length - 1),
  versions: prose.map((content) => ({ content, narrationModel: null })),
});
const draft = (beats: ArcBeat[]): ArcDraft => ({
  id: 'd1', revision: 4, status: 'paused', prompt: 'p', checks: true, anchorSegmentId: '9',
  plan: { title: 't', destination: '', stopAt: '', ledger: [], beats }, pausedReason: null, createdAt: '', updatedAt: '',
});
const stored = (arcDraft: ArcDraft) => ({ bookId: 'b1', templateId: 't1', storySegments: [], longTermMemory: null, arcDraft });
const check = (body: unknown) => POST(new Request('http://localhost/api/books/b1/arc/checkpoint', { method: 'POST', body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: 'b1' }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ kind: 'guest', filter: { guestId: 'g1' } });
  mocks.template.mockResolvedValue({ templateId: 't1' });
  mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
});

it('checks the stored prose of the selected version and saves the verdict under the revision guard', async () => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(stored(draft([beat('a', ['Old', 'Stored prose']), beat('b', [])]))) });
  mocks.checkArcBeat.mockResolvedValue({ verdict: 'on_track', issues: [], observedState: [], remainingBeats: [] });
  // Prose in the body is ignored: the checker reads the stored draft.
  const response = await check({ draftId: 'd1', revision: 4, beatId: 'a', versionIndex: 1, content: 'injected' });

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ verdict: 'on_track', issues: [], observedState: [], adjusted: false, draft: { revision: 5 } });
  expect(body.draft.plan.beats[0].versions[1].check).toEqual({ verdict: 'on_track', issues: [], observedState: [], adjusted: false });
  const [{ draft: checked, beatIndex }] = mocks.checkArcBeat.mock.calls[0];
  expect([beatIndex, checked.plan.beats[0].versions[1].content]).toEqual([0, 'Stored prose']);
  expect(mocks.findOne).toHaveBeenCalledWith({ bookId: 'b1', guestId: 'g1' });
  expect(mocks.updateOne.mock.calls[0][0]).toMatchObject({ bookId: 'b1', guestId: 'g1', 'arcDraft.id': 'd1', 'arcDraft.revision': 4 });
});

it.each([
  ['a segment is being written', 409, { beatId: 'a', versionIndex: 0 }, [beat('a', ['A']), beat('b', [], 'writing')]],
  ['the revision is stale', 409, { beatId: 'a', versionIndex: 0, revision: 3 }, [beat('a', ['A'])]],
  ['the version is not the selected one', 409, { beatId: 'a', versionIndex: 0 }, [beat('a', ['A', 'A2'])]],
  ['the segment is not written', 409, { beatId: 'b', versionIndex: 0 }, [beat('a', ['A']), { ...beat('b', ['B']), status: 'pending' as const }]],
  ['the segment is unknown', 404, { beatId: 'x', versionIndex: 0 }, [beat('a', ['A'])]],
])('refuses before calling the checker when %s', async (_case, status, body, beats) => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(stored(draft(beats))) });
  expect((await check({ draftId: 'd1', revision: 4, ...body })).status).toBe(status);
  expect(mocks.checkArcBeat).not.toHaveBeenCalled();
  expect(mocks.updateOne).not.toHaveBeenCalled();
});

it('returns 409 when the draft changes while the check runs', async () => {
  mocks.findOne.mockReturnValue({ lean: () => Promise.resolve(stored(draft([beat('a', ['A'])]))) });
  mocks.checkArcBeat.mockResolvedValue({ verdict: 'on_track', issues: [], observedState: [], remainingBeats: [] });
  mocks.updateOne.mockResolvedValue({ matchedCount: 0 });
  expect((await check({ draftId: 'd1', revision: 4, beatId: 'a', versionIndex: 0 })).status).toBe(409);
});

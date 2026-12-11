import { describe, expect, it } from 'vitest';
import type { ArcBeat, ArcDraft, ArcPlanContent, Book, Template } from '@/types';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { buildBookStoryContext } from '@/lib/bookStoryContext';
import {
  applyArcBeatAction,
  applyArcDraftAction,
  applyPlanEdit,
  buildCommitSegments,
  buildDraftBook,
  normalizeArcPlan,
  validateArcPlan,
} from './storyArc';

const ledger = [
  { id: 'riders', label: 'riders', start: '20', target: '5' },
  { id: 'day', label: 'day', start: '1', target: '30' },
];

const planBeat = (id: string, riders: string, day: string, direction = `Direction for ${id}.`) => ({
  id, title: id, purpose: '', direction,
  stateAfter: [{ ledgerId: 'riders', value: riders }, { ledgerId: 'day', value: day }],
});

const content = (beats = [planBeat('muster', '20', '1'), planBeat('well', '17', '5'), planBeat('glanton', '5', '30')]): ArcPlanContent => ({
  title: 'The hunt', destination: 'Five reach Glanton.', stopAt: 'Robert approaches.', ledger, beats,
});

const written = (beat: ArcBeat, ...versions: string[]): ArcBeat => ({
  ...beat, status: 'written', selectedVersion: versions.length - 1,
  versions: versions.map((text) => ({ content: text, narrationModel: { service: 'openAi', model: 'gpt' } })),
});

const draftWith = (beats: ArcBeat[]): ArcDraft => ({
  id: 'd1', revision: 3, status: 'paused', prompt: 'Hunt Glanton', checks: false, anchorSegmentId: 's2',
  plan: { ...normalizeArcPlan(content()), beats }, pausedReason: null, createdAt: '', updatedAt: '',
});

const baseBeats = () => normalizeArcPlan(content()).beats;

describe('validateArcPlan', () => {
  it('accepts a plan whose final values match the targets after trimming and case-folding', () => {
    const beats = [planBeat('a', '20', '1'), { ...planBeat('b', ' 5 ', 'DAY 30'), stateAfter: [{ ledgerId: 'riders', value: ' 5 ' }, { ledgerId: 'day', value: 'Day  30' }] }];
    expect(validateArcPlan({ ...content(beats), ledger: [ledger[0], { ...ledger[1], target: 'day 30' }] })).toEqual([]);
  });

  it('reports missing and unknown ledger values, missed targets, blank directions and the segment cap', () => {
    const beats = [
      { ...planBeat('a', '20', '1'), stateAfter: [{ ledgerId: 'riders', value: '20' }, { ledgerId: 'horses', value: '3' }] },
      planBeat('b', '6', '30', '   '),
    ];
    const errors = validateArcPlan(content(beats));
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringContaining('unknown ledger id "horses"'),
      expect.stringContaining('missing a value for "day"'),
      expect.stringContaining('Segment 2 ("b") has no direction'),
      expect.stringContaining('riders = "6", but the target is "5"'),
    ]));
    const thirteen = Array.from({ length: 13 }, (_, index) => planBeat(`b${index}`, '5', '30'));
    expect(validateArcPlan(content(thirteen))).toContainEqual(expect.stringContaining('at most 12'));
  });
});

describe('normalizeArcPlan', () => {
  it('re-keys duplicate or malformed ids and keeps ids of unchanged directions on a redraft', () => {
    const first = normalizeArcPlan(content([planBeat('Same', '20', '1'), planBeat('same', '10', '9'), planBeat('x y', '5', '30')]));
    expect(first.beats.map((beat) => beat.id)).toEqual(['same', 'beat-1', 'beat-2']);
    expect(first.beats.every((beat) => beat.status === 'pending' && beat.versions.length === 0)).toBe(true);

    const redraft = normalizeArcPlan(content([planBeat('new-id', '20', '1', first.beats[2].direction), planBeat('other', '5', '30')]), first);
    expect(redraft.beats.map((beat) => beat.id)).toEqual(['beat-2', 'other']);
  });
});

describe('applyPlanEdit', () => {
  it('keeps segments with prose in place and only applies edits to the rest', () => {
    const beats = baseBeats();
    const current = draftWith([written(beats[0], 'Prose one'), ...beats.slice(1)]).plan;
    const reordered = content([planBeat('well', '17', '5'), planBeat('muster', '20', '1'), planBeat('glanton', '5', '30')]);
    expect(applyPlanEdit(current, reordered)).toMatchObject({ ok: false, status: 409 });

    const edited = content([{ ...planBeat('muster', '20', '1'), direction: 'Ignored edit' }, planBeat('well', '18', '5', 'New well'), planBeat('glanton', '5', '30')]);
    const result = applyPlanEdit(current, edited);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.beats[0]).toBe(current.beats[0]);
    expect(result.value.beats[1]).toMatchObject({ id: 'well', direction: 'New well', status: 'pending' });
  });
});

describe('draft state transitions', () => {
  it('marks later written beats stale when earlier prose changes, and keep clears it', () => {
    const [a, b, c] = baseBeats();
    const draft = draftWith([written(a, 'A1', 'A2'), written(b, 'B1'), written(c, 'C1')]);

    const selected = applyArcBeatAction(draft, a.id, { action: 'select', versionIndex: 0 });
    expect(selected.ok && selected.value.plan.beats.map((beat) => [beat.status, beat.staleSinceBeatId ?? null])).toEqual([
      ['written', null], ['stale', a.id], ['stale', a.id],
    ]);

    // An edit that changes nothing marks nothing stale.
    const unchanged = applyArcBeatAction(draft, b.id, { action: 'editVersion', versionIndex: 0, content: 'B1' });
    expect(unchanged.ok && unchanged.value.plan.beats[2].status).toBe('written');

    if (!selected.ok) return;
    const kept = applyArcBeatAction(selected.value, c.id, { action: 'keep' });
    expect(kept.ok && kept.value.plan.beats[2]).toMatchObject({ status: 'written', staleSinceBeatId: null });
  });

  it('adds versions within the cap, selects the newest, and derives ready when every beat is written', () => {
    const [a, b] = baseBeats();
    const draft = draftWith([written(a, 'A'), { ...written(b, '1', '2', '3', '4', '5'), status: 'writing' }]);
    draft.plan.beats.splice(2);
    draft.plan.beats[1].stateAfter = [{ ledgerId: 'riders', value: '5' }, { ledgerId: 'day', value: '30' }];

    const result = applyArcBeatAction(draft, b.id, { action: 'addVersion', version: { content: '6', narrationModel: null } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.plan.beats[1].versions.map((version) => version.content)).toEqual(['2', '3', '4', '5', '6']);
    expect(result.value.plan.beats[1]).toMatchObject({ status: 'written', selectedVersion: 4 });
    expect(result.value.status).toBe('ready');
  });

  it('refuses to start a beat before the earlier ones are written or while another is writing', () => {
    const [a, b, c] = baseBeats();
    expect(applyArcBeatAction(draftWith([a, b, c]), b.id, { action: 'start' })).toMatchObject({ ok: false, status: 409 });
    expect(applyArcBeatAction(draftWith([written(a, 'A'), { ...b, status: 'writing' }, c]), a.id, { action: 'start' }))
      .toMatchObject({ ok: false, status: 409 });
  });

  it('recovers a beat whose stream was lost by pausing, and rewrites from a beat by resetting it and later beats', () => {
    const [a, b, c] = baseBeats();
    const paused = applyArcDraftAction({ ...draftWith([written(a, 'A'), { ...written(b, 'B'), status: 'writing' }, c]), status: 'writing' }, { action: 'pause', reason: 'Reloaded' });
    expect(paused.ok && [paused.value.status, paused.value.plan.beats[1].status, paused.value.plan.beats[1].versions.length]).toEqual(['paused', 'pending', 1]);

    const rewrite = applyArcDraftAction(draftWith([written(a, 'A'), written(b, 'B'), written(c, 'C')]), { action: 'rewriteFrom', beatId: b.id });
    expect(rewrite.ok && rewrite.value.plan.beats.map((beat) => beat.status)).toEqual(['written', 'pending', 'pending']);
    expect(rewrite.ok && rewrite.value.status).toBe('writing');
  });
});

describe('buildDraftBook', () => {
  const template = {
    templateId: 't', name: 'T', storyBackground: 'Desert.', writingStyle: 'Plain.', imageUrl: null,
    promptBuilder: { narration1: 'BG {background}\nSTORY {currentChapter}', narration2: '{textboxInput}', narrationSystem: 'sys' },
  } as unknown as Template;
  const book: Book = {
    bookId: 'b', name: null, templateId: 't', segmentSummaries: [], chapters: [], longTermMemory: createEmptyLongTermMemoryState(),
    storySegments: [{ id: '1', day: 0, role: 'user', content: 'Go' }, { id: '2', day: 0, role: 'assistant', content: 'They went.' }],
  };

  it('appends selected versions of earlier beats only, stopping at the requested or first unwritten beat', () => {
    const [a, b, c] = baseBeats();
    const draft = draftWith([written(a, 'A old', 'A new'), written(b, 'B'), c]);
    expect(buildDraftBook(book, draft, 1).storySegments.slice(2).map((segment) => segment.content)).toEqual([a.direction, 'A new']);
    expect(buildDraftBook(book, draft, 3).storySegments).toHaveLength(6);
    expect(buildDraftBook(book, draftWith([a, written(b, 'B'), c]), 3).storySegments).toHaveLength(2);
  });

  it('gives the narrator the same context the book will have once the arc is accepted', () => {
    const [a, b, c] = baseBeats();
    const draft = draftWith([written(a, 'A'), written(b, 'B'), c]);
    const committed = buildCommitSegments(draft, b.id, '2', 10);
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(buildBookStoryContext(template, buildDraftBook(book, draft, 2)))
      .toBe(buildBookStoryContext(template, { ...book, storySegments: [...book.storySegments, ...committed.value] }));
  });
});

describe('buildCommitSegments', () => {
  it('pairs each beat as an outline direction and its selected prose, with ids increasing past the last segment', () => {
    const [a, b, c] = baseBeats();
    const draft = draftWith([written(a, 'A0', 'A1'), { ...written(b, 'B'), status: 'stale' }, c]);
    const result = buildCommitSegments(draft, b.id, '5000', 1000);
    expect(result).toEqual({ ok: true, value: [
      { id: '5001', day: 0, role: 'user', content: a.direction, narrationMode: 'outline' },
      { id: '5002', day: 0, role: 'assistant', content: 'A1', narrationModel: { service: 'openAi', model: 'gpt' } },
      { id: '5003', day: 0, role: 'user', content: b.direction, narrationMode: 'outline' },
      { id: '5004', day: 0, role: 'assistant', content: 'B', narrationModel: { service: 'openAi', model: 'gpt' } },
    ] });
    expect(buildCommitSegments(draft, null, null, 1000)).toMatchObject({ ok: false, status: 409 });
    expect(buildCommitSegments(draft, a.id, 'not-a-number', 7000)).toMatchObject({ ok: true, value: [{ id: '7000' }, { id: '7001' }] });
  });
});

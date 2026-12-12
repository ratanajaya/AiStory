import type {
  ArcBeat,
  ArcBeatCheck,
  ArcBeatVersion,
  ArcCheckVerdict,
  ArcDraft,
  ArcDraftStatus,
  ArcLedgerItem,
  ArcLedgerValue,
  ArcPlan,
  ArcPlanBeat,
  ArcPlanContent,
  Book,
  StorySegment,
} from '@/types';
import { validateLlmConfig } from '@/lib/llmSettings';
import _util from '@/utils/_util';

// Shared by the client runner and the arc routes. Everything here is pure.

export const ARC_LIMITS = {
  beats: 12,
  versions: 5,
  ledgerItems: 6,
  prompt: 4_000,
  note: 1_000,
  title: 80,
  destination: 400,
  stopAt: 300,
  plannerNote: 300,
  ledgerLabel: 60,
  ledgerValue: 80,
  beatTitle: 60,
  beatPurpose: 80,
  direction: 2_000,
  // Narration output is capped at 4,096 tokens; this bounds the stored draft (12 x 5 versions).
  versionContent: 32_000,
} as const;

export const ARC_LEDGER_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
export const ARC_BEAT_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

type Result<T> = { ok: true; value: T } | { ok: false; status: number; message: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T>(message: string, status = 400): Result<T> => ({ ok: false, status, message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, maximum?: number) => {
  const trimmed = typeof value === 'string' ? _util.toInputString(value).trim() : '';
  return maximum === undefined ? trimmed : trimmed.slice(0, maximum);
};

// Ledger values compare after trimming, collapsing whitespace and case-folding.
export const normalizeArcValue = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

export const beatLabel = (beat: Pick<ArcPlanBeat, 'title'>, index: number) =>
  beat.title ? `Segment ${index + 1} ("${beat.title}")` : `Segment ${index + 1}`;

//#region Plan parsing, validation, normalization

/**
 * Structural parse of a plan from the planner or the plan editor. Short
 * display fields are trimmed and clamped; rules that the planner can be asked
 * to fix are left to validateArcPlan.
 */
export function parseArcPlanContent(value: unknown): Result<ArcPlanContent> {
  if (!isRecord(value)) return fail('The plan must be an object.');
  if (!Array.isArray(value.ledger)) return fail('The plan ledger must be an array.');
  if (!Array.isArray(value.beats)) return fail('The plan beats must be an array.');

  const ledger: ArcLedgerItem[] = [];
  for (const item of value.ledger) {
    if (!isRecord(item)) return fail('Every ledger item must be an object.');
    ledger.push({
      id: text(item.id),
      label: text(item.label, ARC_LIMITS.ledgerLabel),
      start: text(item.start, ARC_LIMITS.ledgerValue),
      target: text(item.target, ARC_LIMITS.ledgerValue),
    });
  }

  const beats = parsePlanBeats(value.beats);
  if (!beats.ok) return beats;

  const plannerNote = text(value.plannerNote, ARC_LIMITS.plannerNote);
  return ok({
    title: text(value.title, ARC_LIMITS.title),
    destination: text(value.destination, ARC_LIMITS.destination),
    stopAt: text(value.stopAt, ARC_LIMITS.stopAt),
    ledger,
    beats: beats.value,
    ...(plannerNote && { plannerNote }),
  });
}

function parsePlanBeats(value: unknown[]): Result<ArcPlanBeat[]> {
  const beats: ArcPlanBeat[] = [];
  for (const beat of value) {
    if (!isRecord(beat)) return fail('Every beat must be an object.');
    if (!Array.isArray(beat.stateAfter)) return fail('Every beat needs a stateAfter array.');
    const stateAfter: ArcLedgerValue[] = [];
    for (const entry of beat.stateAfter) {
      if (!isRecord(entry)) return fail('Every stateAfter entry must be an object.');
      stateAfter.push({ ledgerId: text(entry.ledgerId), value: text(entry.value, ARC_LIMITS.ledgerValue) });
    }
    beats.push({
      id: text(beat.id),
      title: text(beat.title, ARC_LIMITS.beatTitle),
      purpose: text(beat.purpose, ARC_LIMITS.beatPurpose),
      // Directions are validated, not clamped: cutting one would drop beats.
      direction: typeof beat.direction === 'string' ? _util.toInputString(beat.direction).trim() : '',
      stateAfter,
    });
  }
  return ok(beats);
}

const isBlank = (value: string | null | undefined) => _util.isNullOrWhitespace(value);

/**
 * Returns every rule the plan breaks; an empty array means the plan is valid.
 * Runs on raw plan-editor edits too, so whitespace-only text counts as blank.
 */
export function validateArcPlan(plan: ArcPlanContent): string[] {
  const errors: string[] = [];
  if (plan.beats.length === 0) errors.push('The plan has no segments.');
  if (plan.beats.length > ARC_LIMITS.beats) {
    errors.push(`The plan has ${plan.beats.length} segments; an arc may have at most ${ARC_LIMITS.beats}.`);
  }
  if (plan.ledger.length > ARC_LIMITS.ledgerItems) {
    errors.push(`The ledger has ${plan.ledger.length} items; at most ${ARC_LIMITS.ledgerItems} are allowed.`);
  }

  const ledgerIds = new Set<string>();
  for (const item of plan.ledger) {
    if (!ARC_LEDGER_ID_PATTERN.test(item.id)) {
      errors.push(`Ledger id "${item.id}" must be lowercase letters, digits or underscores, starting with a letter.`);
    }
    if (ledgerIds.has(item.id)) errors.push(`Ledger id "${item.id}" is duplicated.`);
    ledgerIds.add(item.id);
    if (isBlank(item.label) || isBlank(item.start) || isBlank(item.target)) {
      errors.push(`Ledger item "${item.id}" needs a label, a start value and a target value.`);
    }
  }

  plan.beats.forEach((beat, index) => {
    const label = beatLabel(beat, index);
    if (isBlank(beat.direction)) errors.push(`${label} has no direction.`);
    if (beat.direction.length > ARC_LIMITS.direction) {
      errors.push(`${label} has a direction longer than ${ARC_LIMITS.direction} characters.`);
    }
    const seen = new Set<string>();
    for (const entry of beat.stateAfter) {
      if (!ledgerIds.has(entry.ledgerId)) errors.push(`${label} records unknown ledger id "${entry.ledgerId}".`);
      else if (seen.has(entry.ledgerId)) errors.push(`${label} records "${entry.ledgerId}" more than once.`);
      seen.add(entry.ledgerId);
    }
    for (const item of plan.ledger) {
      const entry = beat.stateAfter.find((candidate) => candidate.ledgerId === item.id);
      if (!entry || isBlank(entry.value)) errors.push(`${label} is missing a value for "${item.id}".`);
    }
  });

  const last = plan.beats[plan.beats.length - 1];
  if (last) {
    for (const item of plan.ledger) {
      const value = last.stateAfter.find((entry) => entry.ledgerId === item.id)?.value;
      if (!isBlank(value) && normalizeArcValue(value!) !== normalizeArcValue(item.target)) {
        errors.push(`The final segment ends with ${item.id} = "${value}", but the target is "${item.target}".`);
      }
    }
  }
  return errors;
}

const createPendingBeat = (beat: ArcPlanBeat, id: string, ledger: ArcLedgerItem[]): ArcBeat => ({
  id,
  title: beat.title,
  purpose: beat.purpose,
  direction: beat.direction,
  // Keep ledger order so every beat reads the same way.
  stateAfter: ledger.flatMap((item) => {
    const entry = beat.stateAfter.find((candidate) => candidate.ledgerId === item.id);
    return entry ? [{ ledgerId: item.id, value: entry.value }] : [];
  }),
  status: 'pending',
  versions: [],
  selectedVersion: 0,
});

/**
 * Turns a parsed plan into stored pending beats. Duplicate or malformed beat
 * ids are re-keyed; on a redraft, a beat whose direction did not change keeps
 * its previous id.
 */
export function normalizeArcPlan(content: ArcPlanContent, previous?: ArcPlan | null): ArcPlan {
  const used = new Set<string>();
  const previousIdsByDirection = new Map<string, string>();
  for (const beat of previous?.beats ?? []) {
    if (!previousIdsByDirection.has(beat.direction)) previousIdsByDirection.set(beat.direction, beat.id);
  }
  let counter = 1;
  const freshId = () => {
    while (used.has(`beat-${counter}`)) counter++;
    return `beat-${counter}`;
  };

  const beats = content.beats.map((beat) => {
    const preserved = previousIdsByDirection.get(beat.direction);
    let id = preserved && !used.has(preserved) ? preserved : beat.id.toLowerCase();
    if (!ARC_BEAT_ID_PATTERN.test(id) || used.has(id)) id = freshId();
    used.add(id);
    return createPendingBeat(beat, id, content.ledger);
  });

  return {
    title: content.title || 'Story arc',
    destination: content.destination,
    stopAt: content.stopAt,
    ledger: content.ledger.map((item) => ({ ...item })),
    beats,
    ...(content.plannerNote && { plannerNote: content.plannerNote }),
  };
}

/** The editable part of a stored plan. */
export const toArcPlanContent = (plan: ArcPlan): ArcPlanContent => ({
  title: plan.title,
  destination: plan.destination,
  stopAt: plan.stopAt,
  ledger: plan.ledger.map((item) => ({ ...item })),
  beats: plan.beats.map(({ id, title, purpose, direction, stateAfter }) => ({
    id, title, purpose, direction, stateAfter: stateAfter.map((entry) => ({ ...entry })),
  })),
  ...(plan.plannerNote && { plannerNote: plan.plannerNote }),
});

/** Beats with prose form a prefix of the plan; the plan editor cannot change them. */
export const lockedBeatCount = (plan: ArcPlan) => {
  const index = plan.beats.findIndex((beat) => beat.versions.length === 0);
  return index === -1 ? plan.beats.length : index;
};

/**
 * Applies plan-editor changes. Beats that already have prose stay exactly as
 * stored and must keep their place at the start of the plan, and the ledger
 * ids may not change once any prose exists.
 */
export function applyPlanEdit(current: ArcPlan, edited: ArcPlanContent): Result<ArcPlan> {
  const locked = lockedBeatCount(current);
  if (locked > 0) {
    const sameLockedBeats = current.beats.slice(0, locked).every((beat, index) => edited.beats[index]?.id === beat.id);
    if (!sameLockedBeats) return fail('Segments that already have prose cannot be moved, removed or replaced in the plan.', 409);
    const sameLedger = current.ledger.length === edited.ledger.length
      && current.ledger.every((item, index) => edited.ledger[index]?.id === item.id);
    if (!sameLedger) return fail('Ledger items cannot be added or removed after writing has started.', 409);
  }

  const unlocked = normalizeArcPlan({ ...edited, beats: edited.beats.slice(locked) });
  const plan: ArcPlan = {
    ...unlocked,
    plannerNote: current.plannerNote,
    beats: appendBeats(current.beats.slice(0, locked), unlocked.beats),
  };
  if (!plan.plannerNote) delete plan.plannerNote;
  const errors = validateArcPlan(plan);
  return errors.length ? fail(errors.join(' ')) : ok(plan);
}

/** kept followed by added, re-keying any added beat whose id collides with a kept one. */
function appendBeats(kept: ArcBeat[], added: ArcBeat[]): ArcBeat[] {
  const keptIds = new Set(kept.map((beat) => beat.id));
  const taken = new Set([...keptIds, ...added.map((beat) => beat.id)]);
  let counter = 1;
  return [...kept, ...added.map((beat) => {
    if (!keptIds.has(beat.id)) return beat;
    while (taken.has(`beat-n${counter}`)) counter++;
    const id = `beat-n${counter}`;
    taken.add(id);
    return { ...beat, id };
  })];
}

/**
 * The plan a replan from fromIndex produces: the beats before it exactly as
 * stored, then the planner's beats as fresh pending beats (the old prose from
 * fromIndex on is dropped). Once beats are kept, the ledger keeps its ids and
 * start values; labels and targets may change. Returns the plan and every rule
 * it breaks, so the planner can be asked to fix them.
 */
export function mergeReplan(current: ArcPlan, fromIndex: number, content: ArcPlanContent): { plan: ArcPlan; errors: string[] } {
  const kept = current.beats.slice(0, fromIndex);
  const errors: string[] = [];
  let ledger = content.ledger;
  if (kept.length > 0) {
    const revisedIds = content.ledger.map((item) => item.id);
    const sameIds = revisedIds.length === current.ledger.length && current.ledger.every((item) => revisedIds.includes(item.id));
    if (!sameIds) {
      errors.push(`The ledger must keep exactly these ids, because ${kept.length} segment${kept.length === 1 ? ' is' : 's are'} already written: ${current.ledger.map((item) => item.id).join(', ')}.`);
    }
    ledger = current.ledger.map((item) => {
      const revised = content.ledger.find((candidate) => candidate.id === item.id);
      return { ...item, label: revised?.label || item.label, target: revised?.target || item.target };
    });
  }
  if (content.beats.length === 0) errors.push('Plan at least one segment.');
  if (kept.length + content.beats.length > ARC_LIMITS.beats) {
    errors.push(`Plan at most ${ARC_LIMITS.beats - kept.length} segments after the ${kept.length} written ones.`);
  }

  // Ids of replaced beats whose direction is unchanged carry over.
  const fresh = normalizeArcPlan({ ...content, ledger }, { ...current, beats: current.beats.slice(fromIndex) });
  const plan: ArcPlan = { ...fresh, beats: appendBeats(kept, fresh.beats) };
  errors.push(...validateArcPlan(plan));
  return { plan, errors };
}

//#endregion

//#region Draft state

export const selectedArcVersion = (beat: ArcBeat): ArcBeatVersion | null => {
  const version = beat.versions[beat.selectedVersion];
  return version && !_util.isNullOrWhitespace(version.content) ? version : null;
};

export const isBeatWritten = (beat: ArcBeat) =>
  (beat.status === 'written' || beat.status === 'stale') && selectedArcVersion(beat) !== null;

export const nextPendingBeatIndex = (plan: ArcPlan) => plan.beats.findIndex((beat) => beat.status === 'pending');

/** The ledger values a beat ends with: what its checked prose showed, else what the plan says. */
export const beatEndState = (beat: ArcBeat): ArcLedgerValue[] =>
  selectedArcVersion(beat)?.check?.observedState ?? beat.stateAfter;

/** The ledger values the story holds when beat beatIndex begins. */
export const arcStateBefore = (plan: ArcPlan, beatIndex: number): ArcLedgerValue[] => beatIndex <= 0
  ? plan.ledger.map((item) => ({ ledgerId: item.id, value: item.start }))
  : beatEndState(plan.beats[beatIndex - 1]);

/** Calls one beat costs: its narration, plus a check when checks are on (automatic retries not counted). */
export const arcCallsPerBeat = (checks: boolean) => checks ? 2 : 1;

/** Leading beats that could be accepted right now. */
export const acceptableBeatCount = (plan: ArcPlan) => {
  const index = plan.beats.findIndex((beat) => !isBeatWritten(beat));
  return index === -1 ? plan.beats.length : index;
};

/** Marks every written beat after beatIndex stale: it was written against prose that changed. */
export function markStaleAfter(plan: ArcPlan, beatIndex: number): ArcPlan {
  const source = plan.beats[beatIndex];
  if (!source) return plan;
  return {
    ...plan,
    beats: plan.beats.map((beat, index) => index > beatIndex && beat.status === 'written'
      ? { ...beat, status: 'stale', staleSinceBeatId: source.id }
      : beat),
  };
}

/** 'ready' once every beat is written; otherwise the preferred status ('ready' degrades to 'paused'). */
export const withDerivedArcStatus = (draft: ArcDraft, preferred: ArcDraftStatus = draft.status): ArcDraft => {
  const unfinished = draft.plan.beats.some((beat) => beat.status === 'pending' || beat.status === 'writing');
  if (!unfinished && draft.plan.beats.every(isBeatWritten)) return { ...draft, status: 'ready', pausedReason: null };
  if (preferred === 'ready') return { ...draft, status: 'paused' };
  return { ...draft, status: preferred };
};

const replaceBeat = (plan: ArcPlan, index: number, beat: ArcBeat): ArcPlan => ({
  ...plan,
  beats: plan.beats.map((candidate, candidateIndex) => candidateIndex === index ? beat : candidate),
});

export type ArcDraftAction =
  | { action: 'pause'; reason: string | null }
  | { action: 'resume' }
  | { action: 'rewriteFrom'; beatId: string }
  | { action: 'setChecks'; checks: boolean };

export function parseArcDraftAction(value: unknown): ArcDraftAction | null {
  if (!isRecord(value)) return null;
  if (value.action === 'pause') {
    if (value.reason != null && typeof value.reason !== 'string') return null;
    return { action: 'pause', reason: text(value.reason, 300) || null };
  }
  if (value.action === 'resume') return { action: 'resume' };
  if (value.action === 'rewriteFrom' && typeof value.beatId === 'string' && value.beatId) {
    return { action: 'rewriteFrom', beatId: value.beatId };
  }
  if (value.action === 'setChecks' && typeof value.checks === 'boolean') return { action: 'setChecks', checks: value.checks };
  return null;
}

export function applyArcDraftAction(draft: ArcDraft, action: ArcDraftAction): Result<ArcDraft> {
  // The runner reads the setting before each check, so it may change at any time.
  if (action.action === 'setChecks') return ok({ ...draft, checks: action.checks });

  if (action.action === 'pause') {
    // A beat still marked as writing lost its stream (pause, error or reload).
    const plan: ArcPlan = {
      ...draft.plan,
      beats: draft.plan.beats.map((beat) => beat.status === 'writing' ? { ...beat, status: 'pending' } : beat),
    };
    const status = draft.status === 'planned' && plan.beats.every((beat) => beat.versions.length === 0) ? 'planned' : 'paused';
    return ok(withDerivedArcStatus({ ...draft, plan, pausedReason: action.reason }, status));
  }

  if (draft.plan.beats.some((beat) => beat.status === 'writing')) return fail('A segment is still being written.', 409);

  if (action.action === 'resume') {
    if (validateArcPlan(draft.plan).length > 0) return fail('Fix the plan before writing.', 409);
    return ok(withDerivedArcStatus({ ...draft, pausedReason: null }, 'writing'));
  }

  const index = draft.plan.beats.findIndex((beat) => beat.id === action.beatId);
  if (index === -1) return fail('Segment not found in the arc draft.', 404);
  if (index > 0 && !isBeatWritten(draft.plan.beats[index - 1])) {
    return fail('The segments before this one must be written first.', 409);
  }
  const plan: ArcPlan = {
    ...draft.plan,
    beats: draft.plan.beats.map((beat, beatIndex) => beatIndex >= index
      ? { ...beat, status: 'pending', staleSinceBeatId: null }
      : beat),
  };
  return ok({ ...draft, plan, status: 'writing', pausedReason: null });
}

export type ArcBeatAction =
  | { action: 'start' }
  | { action: 'abort'; restore: 'pending' | 'written' }
  | { action: 'addVersion'; version: ArcBeatVersion }
  | { action: 'select'; versionIndex: number }
  | { action: 'editVersion'; versionIndex: number; content: string }
  | { action: 'editDirection'; direction: string }
  | { action: 'keep' };

export function parseArcBeatAction(value: unknown): ArcBeatAction | null {
  if (!isRecord(value)) return null;
  switch (value.action) {
    case 'start':
    case 'keep':
      return { action: value.action };
    case 'abort':
      return value.restore === 'pending' || value.restore === 'written' ? { action: 'abort', restore: value.restore } : null;
    case 'addVersion': {
      const content = parseVersionContent(value.content);
      if (content === null) return null;
      const model = validateLlmConfig(value.narrationModel, { allowNull: true });
      if (!model.ok) return null;
      return { action: 'addVersion', version: { content, narrationModel: model.value ?? null } };
    }
    case 'select':
      return Number.isInteger(value.versionIndex) ? { action: 'select', versionIndex: value.versionIndex as number } : null;
    case 'editVersion': {
      const content = parseVersionContent(value.content);
      return Number.isInteger(value.versionIndex) && content !== null
        ? { action: 'editVersion', versionIndex: value.versionIndex as number, content }
        : null;
    }
    case 'editDirection': {
      const direction = typeof value.direction === 'string' ? _util.toInputString(value.direction).trim() : '';
      return direction && direction.length <= ARC_LIMITS.direction ? { action: 'editDirection', direction } : null;
    }
    default:
      return null;
  }
}

function parseVersionContent(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > ARC_LIMITS.versionContent) return null;
  const content = _util.cleanupLlmResponse(value);
  return content ? content : null;
}

export function applyArcBeatAction(draft: ArcDraft, beatId: string, action: ArcBeatAction): Result<ArcDraft> {
  const index = draft.plan.beats.findIndex((beat) => beat.id === beatId);
  if (index === -1) return fail('Segment not found in the arc draft.', 404);
  const beat = draft.plan.beats[index];
  const writingElsewhere = draft.plan.beats.some((candidate, candidateIndex) => candidateIndex !== index && candidate.status === 'writing');

  switch (action.action) {
    case 'start': {
      if (writingElsewhere || beat.status === 'writing') return fail('A segment is already being written.', 409);
      if (index > 0 && !isBeatWritten(draft.plan.beats[index - 1])) {
        return fail('The segments before this one must be written first.', 409);
      }
      if (validateArcPlan(draft.plan).length > 0) return fail('Fix the plan before writing.', 409);
      const status = draft.status === 'planned' ? 'writing' : draft.status;
      return ok({ ...draft, status, plan: replaceBeat(draft.plan, index, { ...beat, status: 'writing' }) });
    }
    case 'abort': {
      if (beat.status !== 'writing') return ok(draft);
      const restore = action.restore === 'written' && selectedArcVersion(beat) ? beat.staleSinceBeatId ? 'stale' : 'written' : 'pending';
      return ok(withDerivedArcStatus({ ...draft, plan: replaceBeat(draft.plan, index, { ...beat, status: restore }) }));
    }
    case 'addVersion': {
      if (beat.status !== 'writing') return fail('This segment is not being written.', 409);
      // Keep the newest versions within the cap.
      const versions = [...beat.versions, action.version].slice(-ARC_LIMITS.versions);
      const updated: ArcBeat = { ...beat, status: 'written', staleSinceBeatId: null, versions, selectedVersion: versions.length - 1 };
      return ok(withDerivedArcStatus({ ...draft, plan: markStaleAfter(replaceBeat(draft.plan, index, updated), index) }));
    }
    case 'select':
    case 'editVersion': {
      if (beat.status === 'writing') return fail('This segment is still being written.', 409);
      if (writingElsewhere) return fail('Pause writing before changing earlier segments.', 409);
      if (action.versionIndex < 0 || action.versionIndex >= beat.versions.length) return fail('Version not found.', 404);
      // An edit invalidates the version's continuity check.
      const versions = action.action === 'editVersion'
        ? beat.versions.map((version, versionIndex) => versionIndex === action.versionIndex && version.content !== action.content
          ? { ...version, content: action.content, check: null }
          : version)
        : beat.versions;
      const updated: ArcBeat = { ...beat, versions, selectedVersion: action.versionIndex };
      const changed = updated.selectedVersion !== beat.selectedVersion || versions[action.versionIndex].content !== beat.versions[action.versionIndex].content;
      const plan = replaceBeat(draft.plan, index, updated);
      return ok({ ...draft, plan: changed && isBeatWritten(updated) ? markStaleAfter(plan, index) : plan });
    }
    case 'editDirection': {
      if (beat.status === 'writing') return fail('This segment is still being written.', 409);
      if (beat.direction === action.direction) return ok(draft);
      // Every version was checked against the previous direction.
      const versions = beat.versions.map((version) => ({ ...version, check: null }));
      return ok({ ...draft, plan: replaceBeat(draft.plan, index, { ...beat, direction: action.direction, versions }) });
    }
    case 'keep': {
      if (beat.status !== 'stale') return ok(draft);
      return ok({ ...draft, plan: replaceBeat(draft.plan, index, { ...beat, status: 'written', staleSinceBeatId: null }) });
    }
  }
}

//#endregion

//#region Continuity checks

export const ARC_CHECK_LIMITS = { issues: 6, issue: 200 } as const;
export const ARC_REBALANCE_FAILED = 'Could not rebalance remaining beats';
export const ARC_FINAL_TARGETS_MISSED = 'The final segment does not reach the ledger targets.';

const verdicts: readonly ArcCheckVerdict[] = ['on_track', 'drift', 'off_track'];

export interface ArcCheckOutput {
  verdict: ArcCheckVerdict;
  issues: string[];
  observedState: ArcLedgerValue[];
  // null when the checker returned beats that cannot be parsed.
  remainingBeats: ArcPlanBeat[] | null;
}

/**
 * Normalizes the checker's output for the beat it checked. Observed values
 * are kept in ledger order; a value the checker left out carries the planned
 * value forward, as the checker is told to do.
 */
export function parseArcCheckOutput(value: unknown, plan: ArcPlan, beatIndex: number): Result<ArcCheckOutput> {
  if (!isRecord(value)) return fail('The check must be an object.');
  const verdict = verdicts.find((candidate) => candidate === value.verdict);
  if (!verdict) return fail('The check has no valid verdict.');

  const issues = (Array.isArray(value.issues) ? value.issues : [])
    .map((issue) => text(issue, ARC_CHECK_LIMITS.issue))
    .filter(Boolean)
    .slice(0, ARC_CHECK_LIMITS.issues);

  const observed = new Map<string, string>();
  for (const entry of Array.isArray(value.observedState) ? value.observedState : []) {
    if (!isRecord(entry)) continue;
    const id = text(entry.ledgerId);
    const observedValue = text(entry.value, ARC_LIMITS.ledgerValue);
    if (observedValue && !observed.has(id)) observed.set(id, observedValue);
  }
  const planned = plan.beats[beatIndex]?.stateAfter ?? [];
  const observedState = plan.ledger.map((item) => ({
    ledgerId: item.id,
    value: observed.get(item.id) ?? planned.find((entry) => entry.ledgerId === item.id)?.value ?? '',
  }));

  const remaining = Array.isArray(value.remainingBeats) ? parsePlanBeats(value.remainingBeats) : null;
  return ok({ verdict, issues, observedState, remainingBeats: remaining?.ok ? remaining.value : null });
}

/**
 * The beat a check may run on. Only the selected version of a written beat
 * can be checked, after every earlier beat is written, and never while a beat
 * is being written.
 */
export function findCheckableBeat(draft: ArcDraft, beatId: string, versionIndex: number): Result<number> {
  if (draft.plan.beats.some((beat) => beat.status === 'writing')) return fail('A segment is still being written.', 409);
  const index = draft.plan.beats.findIndex((beat) => beat.id === beatId);
  if (index === -1) return fail('Segment not found in the arc draft.', 404);
  const beat = draft.plan.beats[index];
  if (versionIndex < 0 || versionIndex >= beat.versions.length) return fail('Version not found.', 404);
  if (!isBeatWritten(beat)) return fail('This segment is not written yet.', 409);
  if (versionIndex !== beat.selectedVersion) return fail('Only the selected version can be checked.', 409);
  if (draft.plan.beats.slice(0, index).some((earlier) => !isBeatWritten(earlier))) {
    return fail('The segments before this one must be written first.', 409);
  }
  return ok(index);
}

/** Whether a drift found in beat beatIndex may revise the beats after it: only when none of them is written. */
export const canRebalanceAfter = (plan: ArcPlan, beatIndex: number) =>
  plan.beats.slice(beatIndex + 1).every((beat) => beat.status === 'pending');

const beatContent = ({ id, title, purpose, direction, stateAfter }: ArcPlanBeat) => ({ id, title, purpose, direction, stateAfter });

/**
 * Replaces the unwritten beats after beatIndex with the checker's revision,
 * when the plan it yields is valid starting from the observed state: every
 * ledger value is recorded and the final segment reaches the targets. A
 * revised beat that keeps its id keeps its earlier versions, until the first
 * new beat, so beats with prose stay a prefix of the plan.
 */
function rebalanceAfter(
  plan: ArcPlan,
  beatIndex: number,
  observedState: ArcLedgerValue[],
  revised: ArcPlanBeat[] | null,
): Result<{ plan: ArcPlan; adjusted: boolean }> {
  const remaining = plan.beats.slice(beatIndex + 1);
  // The final segment has nothing after it to absorb a drift.
  const proposed = remaining.length === 0 ? [] : revised;
  if (!proposed || (remaining.length > 0 && proposed.length === 0)) return fail(ARC_REBALANCE_FAILED, 422);

  const kept = plan.beats.slice(0, beatIndex + 1);
  const normalized = normalizeArcPlan({ ...toArcPlanContent(plan), beats: proposed }, { ...plan, beats: remaining }).beats;
  const previousById = new Map(remaining.map((beat) => [beat.id, beat]));
  let carryVersions = true;
  const tail = appendBeats(kept, normalized).slice(kept.length).map((beat) => {
    const previous = previousById.get(beat.id);
    if (!carryVersions || !previous?.versions.length) {
      carryVersions = false;
      return beat;
    }
    return { ...beat, versions: previous.versions, selectedVersion: previous.selectedVersion };
  });

  const fromObserved = [...plan.beats.slice(0, beatIndex), { ...plan.beats[beatIndex], stateAfter: observedState }, ...tail];
  if (validateArcPlan({ ...plan, beats: fromObserved }).length > 0) {
    return fail(remaining.length === 0 ? ARC_FINAL_TARGETS_MISSED : ARC_REBALANCE_FAILED, 422);
  }
  const adjusted = JSON.stringify(tail.map(beatContent)) !== JSON.stringify(remaining.map(beatContent));
  return ok({ plan: { ...plan, beats: [...kept, ...tail] }, adjusted });
}

/**
 * Records a check on the beat's selected version. On drift, the unwritten
 * beats after it are revised when possible; a revision that fails validation
 * is never applied, and the verdict becomes off_track instead. A drift with
 * written beats after it is recorded without changing the plan.
 */
export function applyArcCheck(draft: ArcDraft, beatIndex: number, output: ArcCheckOutput): { draft: ArcDraft; check: ArcBeatCheck } {
  let plan = draft.plan;
  let verdict = output.verdict;
  const issues = [...output.issues];
  let adjusted = false;
  if (verdict === 'drift' && canRebalanceAfter(plan, beatIndex)) {
    const rebalanced = rebalanceAfter(plan, beatIndex, output.observedState, output.remainingBeats);
    if (rebalanced.ok) {
      plan = rebalanced.value.plan;
      adjusted = rebalanced.value.adjusted;
    } else {
      verdict = 'off_track';
      issues.push(rebalanced.message);
    }
  }

  const check: ArcBeatCheck = { verdict, issues, observedState: output.observedState, adjusted };
  const beat = plan.beats[beatIndex];
  const versions = beat.versions.map((version, index) => index === beat.selectedVersion ? { ...version, check } : version);
  return { draft: { ...draft, plan: replaceBeat(plan, beatIndex, { ...beat, versions }) }, check };
}

//#endregion

//#region Story context and commit

const draftPair = (beat: ArcBeat, version: ArcBeatVersion, userId: string, assistantId: string): StorySegment[] => [
  { id: userId, day: 0, role: 'user', content: beat.direction, narrationMode: 'outline' },
  {
    id: assistantId,
    day: 0,
    role: 'assistant',
    content: version.content,
    ...(version.narrationModel && { narrationModel: version.narrationModel }),
  },
];

/**
 * The committed book plus the draft's earlier beats as in-memory segment
 * pairs, so beat k is narrated (and later checked) against the same story
 * the book will hold once the arc is accepted.
 */
export function buildDraftBook<T extends Book>(book: T, draft: Pick<ArcDraft, 'plan'> | null, beforeBeatIndex: number): T {
  if (!draft) return book;
  const pairs: StorySegment[] = [];
  for (const [index, beat] of draft.plan.beats.entries()) {
    if (index >= beforeBeatIndex) break;
    const version = selectedArcVersion(beat);
    if (!version) break;
    pairs.push(...draftPair(beat, version, `arc-${beat.id}-direction`, `arc-${beat.id}-prose`));
  }
  return { ...book, storySegments: [...book.storySegments, ...pairs] };
}

/**
 * The story an Enhance of beat beatIndex works in: the draft book before it,
 * then the beat's own direction. The enhancer appends the prose it edits.
 */
export function buildBeatContextBook<T extends Book>(book: T, draft: Pick<ArcDraft, 'plan'>, beatIndex: number): T {
  const base = buildDraftBook(book, draft, beatIndex);
  const beat = draft.plan.beats[beatIndex];
  if (!beat) return base;
  const direction: StorySegment = { id: `arc-${beat.id}-direction`, day: 0, role: 'user', content: beat.direction, narrationMode: 'outline' };
  return { ...base, storySegments: [...base.storySegments, direction] };
}

/**
 * The segment pairs an accept appends: one user direction (Full outline) and
 * one assistant prose segment per beat, through throughBeatId (default: all).
 * IDs follow the timestamp-string convention and always increase past the
 * book's last segment.
 */
export function buildCommitSegments(
  draft: Pick<ArcDraft, 'plan'>,
  throughBeatId: string | null,
  lastSegmentId: string | null,
  now = Date.now(),
): Result<StorySegment[]> {
  const throughIndex = throughBeatId === null
    ? draft.plan.beats.length - 1
    : draft.plan.beats.findIndex((beat) => beat.id === throughBeatId);
  if (throughIndex < 0) return fail('Segment not found in the arc draft.', 404);

  const lastNumericId = lastSegmentId !== null && /^\d+$/.test(lastSegmentId) ? Number(lastSegmentId) : 0;
  let nextId = Math.max(now, Number.isSafeInteger(lastNumericId) ? lastNumericId + 1 : 0);
  const segments: StorySegment[] = [];
  for (const [index, beat] of draft.plan.beats.slice(0, throughIndex + 1).entries()) {
    const version = isBeatWritten(beat) ? selectedArcVersion(beat) : null;
    if (!version) return fail(`${beatLabel(beat, index)} is not written yet.`, 409);
    segments.push(...draftPair(beat, version, String(nextId), String(nextId + 1)));
    nextId += 2;
  }
  return ok(segments);
}

//#endregion

//#region Request parsing

export interface ArcDraftRef {
  draftId: string;
  revision: number;
}

export function parseArcDraftRef(value: unknown): ArcDraftRef | null {
  if (!isRecord(value) || typeof value.draftId !== 'string' || !value.draftId
    || !Number.isInteger(value.revision) || (value.revision as number) < 0) return null;
  return { draftId: value.draftId, revision: value.revision as number };
}

export function parseArcText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = _util.toInputString(value).trim();
  return trimmed && trimmed.length <= maximum ? trimmed : null;
}

//#endregion

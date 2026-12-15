import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import dbConnect from '@/lib/mongodb';
import { BookModel } from '@/models';
import { getActor, guardGuestMutation, type Actor } from '@/lib/guest';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import { safeProviderError } from '@/lib/providerError';
import { getMergedTemplate } from '@/lib/mergedTemplate';
import { normalizeLongTermMemoryState } from '@/lib/bookMemory';
import {
  ARC_LIMITS,
  applyPlanEdit,
  isBeatWritten,
  lockedBeatCount,
  parseArcDraftRef,
  parseArcPlanContent,
  parseArcText,
  withDerivedArcStatus,
  type ArcDraftRef,
} from '@/lib/storyArc';
import { ArcGenerationError, planArc } from '@/lib/storyArcGeneration';
import { ARC_CHANGED_MESSAGE, findArcBook, mutateArcDraft, writeArcDraft } from '@/lib/storyArcStore';
import type { ArcDraft, ArcPlan } from '@/types';

export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

// Runs after generation, inside the guest mutation guard, so the transaction
// never spans the LLM call.
const persistPlan = guardGuestMutation(async (options: {
  bookId: string;
  actor: Actor;
  base: ArcDraft | null;
  anchorSegmentId: string | null;
  plan: ArcPlan;
  prompt: string;
  checks: boolean;
}) => {
  const now = new Date().toISOString();
  if (options.base) {
    // A replan keeps the written beats before it, so the draft resumes paused.
    const next = { ...options.base, plan: options.plan, pausedReason: null };
    const saved = await writeArcDraft(options.bookId, options.actor, options.base,
      withDerivedArcStatus(next, lockedBeatCount(options.plan) === 0 ? 'planned' : 'paused'));
    return saved ? NextResponse.json(saved) : errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
  }

  const draft: ArcDraft = {
    id: randomUUID(),
    revision: 0,
    status: 'planned',
    prompt: options.prompt,
    checks: options.checks,
    anchorSegmentId: options.anchorSegmentId,
    plan: options.plan,
    pausedReason: null,
    createdAt: now,
    updatedAt: now,
  };
  await dbConnect();
  const result = await BookModel.updateOne({
    bookId: options.bookId,
    ...options.actor.filter,
    arcDraft: null,
    // The story must still end where it ended when planning began.
    $expr: { $eq: [{ $ifNull: [{ $arrayElemAt: ['$storySegments.id', -1] }, null] }, options.anchorSegmentId] },
  }, { $set: { arcDraft: draft } });
  if (!result.matchedCount) {
    return errorResponseFromMessage('The book changed while the plan was being drafted. Reload and try again.', 409);
  }
  return NextResponse.json(draft);
});

type PlanRequest =
  | { kind: 'create'; prompt: string; checks: boolean }
  | { kind: 'redraft'; ref: ArcDraftRef; note: string }
  | { kind: 'replan'; ref: ArcDraftRef; fromBeatId: string; note: string | null };

function parsePlanRequest(body: unknown): PlanRequest | string {
  const value = (body ?? {}) as Record<string, unknown>;
  if (value.draftId === undefined) {
    const prompt = parseArcText(value.prompt, ARC_LIMITS.prompt);
    if (!prompt) return `Describe the arc in up to ${ARC_LIMITS.prompt} characters.`;
    if (value.checks !== undefined && typeof value.checks !== 'boolean') return 'checks must be a boolean.';
    return { kind: 'create', prompt, checks: value.checks === true };
  }

  const ref = parseArcDraftRef(value);
  if (value.fromBeatId !== undefined) {
    // The note is optional; a blank one counts as none.
    const rawNote = value.note ?? '';
    const note = typeof rawNote === 'string' && rawNote.trim() ? parseArcText(rawNote, ARC_LIMITS.note) : null;
    const invalidNote = typeof rawNote !== 'string' || (rawNote.trim() !== '' && !note);
    if (!ref || typeof value.fromBeatId !== 'string' || !value.fromBeatId || invalidNote) {
      return `A replan needs the draft id, its revision, the segment to replan from and an optional note of up to ${ARC_LIMITS.note} characters.`;
    }
    return { kind: 'replan', ref, fromBeatId: value.fromBeatId, note };
  }

  const note = parseArcText(value.note, ARC_LIMITS.note);
  if (!ref || !note) return `A redraft needs the draft id, its revision and a note of up to ${ARC_LIMITS.note} characters.`;
  return { kind: 'redraft', ref, note };
}

/** Checks the stored draft allows the redraft or replan; returns the replan's start index. */
function checkRevision(current: ArcDraft | null, input: Exclude<PlanRequest, { kind: 'create' }>) {
  if (!current || current.id !== input.ref.draftId || current.revision !== input.ref.revision) {
    return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
  }
  if (current.plan.beats.some((beat) => beat.status === 'writing')) {
    return errorResponseFromMessage('A segment is still being written.', 409);
  }
  if (input.kind === 'redraft') {
    return lockedBeatCount(current.plan) > 0
      ? errorResponseFromMessage('Redraft is available until the first segment is written. Use Replan from here instead.', 409)
      : null;
  }
  const index = current.plan.beats.findIndex((beat) => beat.id === input.fromBeatId);
  if (index === -1) return errorResponseFromMessage('Segment not found in the arc draft.', 404);
  if (current.plan.beats.slice(0, index).some((beat) => !isBeatWritten(beat))) {
    return errorResponseFromMessage('The segments before this one must be written first.', 409);
  }
  return index;
}

// Creates a draft from a prompt, redrafts an unwritten plan with a note, or
// replans from a beat: the beats before it stay as written and the planner
// rewrites the rest, starting from the ledger values they observed.
export async function POST(request: Request, { params }: Params) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const input = parsePlanRequest(await request.json().catch(() => null));
    if (typeof input === 'string') return errorResponseFromMessage(input, 400);

    const { id } = await params;
    const book = await findArcBook(id, actor);
    if (!book) return errorResponseFromMessage('Book not found', 404);
    const current = book.arcDraft ?? null;
    let fromBeatIndex: number | null = null;
    if (input.kind === 'create') {
      if (current) return errorResponseFromMessage('This book already has an arc draft. Accept or discard it first.', 409);
    } else {
      const checked = checkRevision(current, input);
      if (checked instanceof Response) return checked;
      fromBeatIndex = checked;
    }

    const template = await getMergedTemplate(book.templateId, actor);
    if (!template) return errorResponseFromMessage('Book template not found', 404);

    const arcPrompt = current?.prompt ?? (input.kind === 'create' ? input.prompt : '');
    const plan = await planArc({
      book: { ...book, longTermMemory: normalizeLongTermMemoryState(book.longTermMemory) },
      template,
      prompt: arcPrompt,
      currentPlan: current?.plan ?? null,
      note: input.kind === 'create' ? null : input.note,
      fromBeatIndex,
      request,
    });

    return persistPlan({
      bookId: id,
      actor,
      base: current,
      anchorSegmentId: book.storySegments.at(-1)?.id ?? null,
      plan,
      prompt: arcPrompt,
      checks: input.kind === 'create' && input.checks,
    });
  } catch (error) {
    if (error instanceof ArcGenerationError) {
      // Provider failures are reduced to a safe message; validation failures carry only plan issues.
      return errorResponse(error.cause !== undefined ? safeProviderError(error.cause) : new Error(error.message), error.status);
    }
    return errorResponse(safeProviderError(error));
  }
}

async function putHandler(request: Request, { params }: Params) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    const ref = parseArcDraftRef(body);
    const parsed = parseArcPlanContent(body?.plan);
    if (!ref) return errorResponseFromMessage('The draft id and revision are required.', 400);
    if (!parsed.ok) return errorResponseFromMessage(parsed.message, 400);

    const { id } = await params;
    return mutateArcDraft(id, actor, ref, (draft) => {
      if (draft.plan.beats.some((beat) => beat.status === 'writing')) {
        return { ok: false, status: 409, message: 'Pause writing before editing the plan.' };
      }
      const edited = applyPlanEdit(draft.plan, parsed.value);
      if (!edited.ok) return edited;
      const next = { ...draft, plan: edited.value };
      return {
        ok: true,
        value: lockedBeatCount(edited.value) === 0
          ? { ...next, status: 'planned' }
          : withDerivedArcStatus(next, draft.status === 'writing' ? 'paused' : draft.status),
      };
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const PUT = guardGuestMutation(putHandler);

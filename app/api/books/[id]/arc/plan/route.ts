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
  lockedBeatCount,
  parseArcDraftRef,
  parseArcPlanContent,
  parseArcText,
  withDerivedArcStatus,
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
}) => {
  const now = new Date().toISOString();
  if (options.base) {
    const saved = await writeArcDraft(options.bookId, options.actor, options.base, {
      ...options.base,
      plan: options.plan,
      status: 'planned',
      pausedReason: null,
    });
    return saved ? NextResponse.json(saved) : errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
  }

  const draft: ArcDraft = {
    id: randomUUID(),
    revision: 0,
    status: 'planned',
    prompt: options.prompt,
    checks: false,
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

export async function POST(request: Request, { params }: Params) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    const isRedraft = body?.draftId !== undefined;
    const ref = isRedraft ? parseArcDraftRef(body) : null;
    const note = isRedraft ? parseArcText(body?.note, ARC_LIMITS.note) : null;
    const prompt = isRedraft ? null : parseArcText(body?.prompt, ARC_LIMITS.prompt);
    if (isRedraft && (!ref || !note)) {
      return errorResponseFromMessage(`A redraft needs the draft id, its revision and a note of up to ${ARC_LIMITS.note} characters.`, 400);
    }
    if (!isRedraft && !prompt) {
      return errorResponseFromMessage(`Describe the arc in up to ${ARC_LIMITS.prompt} characters.`, 400);
    }

    const { id } = await params;
    const book = await findArcBook(id, actor);
    if (!book) return errorResponseFromMessage('Book not found', 404);
    const current = book.arcDraft ?? null;
    if (!isRedraft && current) {
      return errorResponseFromMessage('This book already has an arc draft. Accept or discard it first.', 409);
    }
    if (isRedraft) {
      if (!current || current.id !== ref!.draftId || current.revision !== ref!.revision) {
        return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
      }
      if (current.plan.beats.some((beat) => beat.status === 'writing')) {
        return errorResponseFromMessage('A segment is still being written.', 409);
      }
      if (lockedBeatCount(current.plan) > 0) {
        return errorResponseFromMessage('Redraft is available until the first segment is written. Discard the draft to start over.', 409);
      }
    }

    const template = await getMergedTemplate(book.templateId, actor);
    if (!template) return errorResponseFromMessage('Book template not found', 404);

    const arcPrompt = current?.prompt ?? prompt!;
    const plan = await planArc({
      book: { ...book, longTermMemory: normalizeLongTermMemoryState(book.longTermMemory) },
      template,
      prompt: arcPrompt,
      currentPlan: current?.plan ?? null,
      note,
      request,
    });

    return persistPlan({
      bookId: id,
      actor,
      base: current,
      anchorSegmentId: book.storySegments.at(-1)?.id ?? null,
      plan,
      prompt: arcPrompt,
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

import { NextResponse } from 'next/server';
import { getActor, guardGuestMutation, type Actor } from '@/lib/guest';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import { safeProviderError } from '@/lib/providerError';
import { getMergedTemplate } from '@/lib/mergedTemplate';
import { normalizeLongTermMemoryState } from '@/lib/bookMemory';
import { applyArcCheck, findCheckableBeat, parseArcDraftRef } from '@/lib/storyArc';
import { ArcGenerationError, checkArcBeat } from '@/lib/storyArcGeneration';
import { ARC_CHANGED_MESSAGE, findArcBook, writeArcDraft } from '@/lib/storyArcStore';
import type { ArcBeatCheck, ArcDraft } from '@/types';

export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

// Runs after the check, inside the guest mutation guard, so the transaction
// never spans the LLM call. The revision guard rejects a draft that changed
// while the check ran.
const persistCheck = guardGuestMutation(async (options: {
  bookId: string;
  actor: Actor;
  base: ArcDraft;
  next: ArcDraft;
  check: ArcBeatCheck;
}) => {
  const saved = await writeArcDraft(options.bookId, options.actor, options.base, options.next);
  if (!saved) return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
  return NextResponse.json({ ...options.check, draft: saved });
});

// Checks the stored prose of one beat's selected version (never prose from
// the client) against its direction and the ledger. On drift, the unwritten
// beats after it are revised when the revision validates.
export async function POST(request: Request, { params }: Params) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    const ref = parseArcDraftRef(body);
    const beatId = typeof body?.beatId === 'string' && body.beatId ? body.beatId as string : null;
    const versionIndex = Number.isInteger(body?.versionIndex) ? body.versionIndex as number : null;
    if (!ref || !beatId || versionIndex === null) {
      return errorResponseFromMessage('The draft id, revision, segment id and version index are required.', 400);
    }

    const { id } = await params;
    const book = await findArcBook(id, actor);
    if (!book) return errorResponseFromMessage('Book not found', 404);
    const draft = book.arcDraft;
    if (!draft) return errorResponseFromMessage('This book has no arc draft.', 404);
    if (draft.id !== ref.draftId || draft.revision !== ref.revision) return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
    const checkable = findCheckableBeat(draft, beatId, versionIndex);
    if (!checkable.ok) return errorResponseFromMessage(checkable.message, checkable.status);

    const template = await getMergedTemplate(book.templateId, actor);
    if (!template) return errorResponseFromMessage('Book template not found', 404);

    const output = await checkArcBeat({
      book: { ...book, longTermMemory: normalizeLongTermMemoryState(book.longTermMemory) },
      template,
      draft,
      beatIndex: checkable.value,
      request,
    });
    const { draft: next, check } = applyArcCheck(draft, checkable.value, output);
    return persistCheck({ bookId: id, actor, base: draft, next, check });
  } catch (error) {
    if (error instanceof ArcGenerationError) {
      // Provider failures are reduced to a safe message; validation failures carry only the parse issue.
      return errorResponse(error.cause !== undefined ? safeProviderError(error.cause) : new Error(error.message), error.status);
    }
    return errorResponse(safeProviderError(error));
  }
}

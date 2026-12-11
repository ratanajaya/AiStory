import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { BookModel } from '@/models';
import { getActor, guardGuestMutation } from '@/lib/guest';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import { applyArcDraftAction, parseArcDraftAction, parseArcDraftRef } from '@/lib/storyArc';
import { mutateArcDraft } from '@/lib/storyArcStore';

type Params = { params: Promise<{ id: string }> };

// Draft status: pause (also recovers beats whose stream was lost), resume, rewrite from a beat.
async function patchHandler(request: Request, { params }: Params) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    const ref = parseArcDraftRef(body);
    const action = parseArcDraftAction(body);
    if (!ref || !action) return errorResponseFromMessage('Invalid arc draft action.', 400);

    const { id } = await params;
    return mutateArcDraft(id, actor, ref, (draft) => applyArcDraftAction(draft, action));
  } catch (error) {
    return errorResponse(error);
  }
}

// Discard: removes the draft. The committed story never changed.
async function deleteHandler(request: Request, { params }: Params) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const draftId = new URL(request.url).searchParams.get('draftId');
    if (!draftId) return errorResponseFromMessage('draftId is required.', 400);

    await dbConnect();
    const { id } = await params;
    const result = await BookModel.updateOne(
      { bookId: id, ...actor.filter, 'arcDraft.id': draftId },
      { $unset: { arcDraft: '' } },
    );
    if (!result.matchedCount) {
      const book = await BookModel.findOne({ bookId: id, ...actor.filter }).select('arcDraft').lean<{ arcDraft?: { id: string } | null }>();
      if (!book) return errorResponseFromMessage('Book not found', 404);
      // Already gone: discarding is idempotent. A different draft is not ours to remove.
      if (book.arcDraft) return errorResponseFromMessage('A different arc draft is open. Reload the book.', 409);
    }
    return NextResponse.json({ discarded: true });
  } catch (error) {
    return errorResponse(error);
  }
}

export const PATCH = guardGuestMutation(patchHandler);
export const DELETE = guardGuestMutation(deleteHandler);

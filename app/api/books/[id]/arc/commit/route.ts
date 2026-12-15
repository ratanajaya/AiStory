import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { BookModel } from '@/models';
import { getActor, guardGuestMutation } from '@/lib/guest';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import { parseStorySegment } from '@/lib/bookMutationValidation';
import { buildCommitSegments, parseArcDraftRef } from '@/lib/storyArc';
import { ARC_CHANGED_MESSAGE, findArcBook } from '@/lib/storyArcStore';

const STORY_CHANGED_MESSAGE = 'The story changed since this arc began, so the draft no longer attaches to its end. Reload the book.';

// Accept: builds the segment pairs from the stored draft (never from the
// client), appends them and removes the draft in one atomic update.
async function postHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    const ref = parseArcDraftRef(body);
    const throughBeatId = body?.throughBeatId ?? null;
    if (!ref || (throughBeatId !== null && (typeof throughBeatId !== 'string' || !throughBeatId))) {
      return errorResponseFromMessage('The draft id, revision and an optional throughBeatId are required.', 400);
    }

    const { id } = await params;
    const book = await findArcBook(id, actor);
    if (!book) return errorResponseFromMessage('Book not found', 404);
    const draft = book.arcDraft;
    if (!draft) return errorResponseFromMessage('This book has no arc draft.', 404);
    if (draft.id !== ref.draftId || draft.revision !== ref.revision) return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
    if (draft.plan.beats.some((beat) => beat.status === 'writing')) {
      return errorResponseFromMessage('A segment is still being written.', 409);
    }

    const lastSegmentId = book.storySegments.at(-1)?.id ?? null;
    if (lastSegmentId !== draft.anchorSegmentId) return errorResponseFromMessage(STORY_CHANGED_MESSAGE, 409);

    const built = buildCommitSegments(draft, throughBeatId, lastSegmentId);
    if (!built.ok) return errorResponseFromMessage(built.message, built.status);
    const segments = built.value.map(parseStorySegment);
    if (segments.some((segment) => segment === null)) return errorResponseFromMessage('The arc draft holds an invalid segment.', 400);

    await dbConnect();
    const result = await BookModel.updateOne({
      bookId: id,
      ...actor.filter,
      'arcDraft.id': draft.id,
      'arcDraft.revision': draft.revision,
      $expr: { $eq: [{ $ifNull: [{ $arrayElemAt: ['$storySegments.id', -1] }, null] }, draft.anchorSegmentId] },
    }, {
      $push: { storySegments: { $each: segments } },
      $unset: { arcDraft: '' },
    }, { runValidators: true });
    if (!result.matchedCount) return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);

    return NextResponse.json({ segments });
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = guardGuestMutation(postHandler);

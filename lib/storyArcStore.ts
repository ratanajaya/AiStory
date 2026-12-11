import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { BookModel } from '@/models';
import type { Actor } from '@/lib/guest';
import type { ArcDraft, Book } from '@/types';
import type { ArcDraftRef } from '@/lib/storyArc';
import { errorResponseFromMessage } from '@/lib/apiError';

export const ARC_CHANGED_MESSAGE = 'The arc draft changed in another tab or window. Reload the book to continue.';

export async function findArcBook(bookId: string, actor: Actor): Promise<Book | null> {
  await dbConnect();
  return BookModel.findOne({ bookId, ...actor.filter }).lean<Book>();
}

/** Owner-scoped filter that only matches the draft at the given revision. */
export const arcDraftFilter = (bookId: string, actor: Actor, ref: { id: string; revision: number }) => ({
  bookId,
  ...actor.filter,
  'arcDraft.id': ref.id,
  'arcDraft.revision': ref.revision,
});

/** Replaces the whole draft if it is still at base.revision. Returns null on a conflict. */
export async function writeArcDraft(bookId: string, actor: Actor, base: ArcDraft, next: ArcDraft): Promise<ArcDraft | null> {
  const saved: ArcDraft = { ...next, id: base.id, revision: base.revision + 1, updatedAt: new Date().toISOString() };
  const result = await BookModel.updateOne(arcDraftFilter(bookId, actor, base), { $set: { arcDraft: saved } });
  return result.matchedCount ? saved : null;
}

type DraftMutation = (draft: ArcDraft, book: Book) =>
  | { ok: true; value: ArcDraft }
  | { ok: false; status: number; message: string };

/**
 * Loads the actor's book, checks the client's draft id and revision, applies
 * the mutation and writes it back with optimistic concurrency.
 */
export async function mutateArcDraft(bookId: string, actor: Actor, ref: ArcDraftRef, mutate: DraftMutation) {
  const book = await findArcBook(bookId, actor);
  if (!book) return errorResponseFromMessage('Book not found', 404);
  const draft = book.arcDraft;
  if (!draft) return errorResponseFromMessage('This book has no arc draft.', 404);
  if (draft.id !== ref.draftId || draft.revision !== ref.revision) return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);

  const result = mutate(draft, book);
  if (!result.ok) return errorResponseFromMessage(result.message, result.status);
  const saved = await writeArcDraft(bookId, actor, draft, result.value);
  if (!saved) return errorResponseFromMessage(ARC_CHANGED_MESSAGE, 409);
  return NextResponse.json(saved);
}

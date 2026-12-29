import { NextResponse } from 'next/server';
import { getActor, guardGuestMutation } from '@/lib/guest';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import dbConnect from '@/lib/mongodb';
import { BookModel } from '@/models';
import {
  applyMemoryPatch,
  diffLongTermMemory,
  getAssistantSegmentsThrough,
  normalizeLongTermMemoryState,
  parseMemoryPatchOperations,
  validateLongTermMemoryContent,
} from '@/lib/bookMemory';
import { fingerprintAssistantSegments, fingerprintStoryContext } from '@/lib/bookMemoryGeneration';
import { isMemoryProposalSource } from '@/lib/bookMutationValidation';
import { buildBookStoryReference } from '@/lib/bookStoryContext';
import { getMergedTemplate } from '@/lib/mergedTemplate';

const revisionFilter = (baseRevision: number) => baseRevision === 0
  ? { $or: [{ 'longTermMemory.revision': 0 }, { longTermMemory: { $exists: false } }] }
  : { 'longTermMemory.revision': baseRevision };

async function putHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);
    const ownership = actor.filter;

    const body = await request.json();
    const baseRevision = body?.baseRevision;
    const contentResult = validateLongTermMemoryContent(body?.content);
    if (!Number.isInteger(baseRevision) || baseRevision < 0 || !contentResult.ok) {
      return errorResponseFromMessage(contentResult.ok ? 'baseRevision is invalid' : contentResult.message, 400);
    }

    await dbConnect();
    const { id } = await params;
    const current = await BookModel.findOne({ bookId: id, ...ownership }).select('longTermMemory');
    if (!current) return errorResponseFromMessage('Book not found', 404);
    const currentMemory = normalizeLongTermMemoryState(current.longTermMemory);
    if (currentMemory.revision !== baseRevision) {
      return errorResponseFromMessage('Long-term memory changed. Reload before saving.', 409);
    }

    const nextMemory = {
      content: contentResult.value,
      revision: baseRevision + 1,
      checkpoint: currentMemory.checkpoint,
      updatedAt: new Date().toISOString(),
    };
    const updated = await BookModel.findOneAndUpdate(
      { bookId: id, ...ownership, ...revisionFilter(baseRevision) },
      { $set: { longTermMemory: nextMemory } },
      { new: true, runValidators: true },
    ).select('longTermMemory');

    if (!updated) return errorResponseFromMessage('Long-term memory changed. Reload before saving.', 409);
    return NextResponse.json(normalizeLongTermMemoryState(updated.longTermMemory));
  } catch (error) {
    return errorResponse(error);
  }
}

async function patchHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);
    const ownership = actor.filter;

    const body = await request.json().catch(() => null);
    const baseRevision = body?.baseRevision;
    const operationsResult = parseMemoryPatchOperations(body?.operations);
    const source: unknown = body?.source;
    if (!Number.isInteger(baseRevision) || baseRevision < 0 || !operationsResult.ok
      || !isMemoryProposalSource(source)) {
      return errorResponseFromMessage(
        operationsResult.ok ? 'Memory proposal payload is invalid.' : operationsResult.message,
        400,
      );
    }

    await dbConnect();
    const { id } = await params;
    const current = await BookModel.findOne({ bookId: id, ...ownership });
    if (!current) return errorResponseFromMessage('Book not found', 404);
    const currentMemory = normalizeLongTermMemoryState(current.longTermMemory);
    if (currentMemory.revision !== baseRevision) {
      return errorResponseFromMessage('The memory proposal is stale. Generate it again.', 409);
    }

    let checkpoint = currentMemory.checkpoint;
    if (source.mode === 'prompt') {
      if (source.contextFingerprint !== null) {
        const template = await getMergedTemplate(current.templateId, actor);
        if (!template || fingerprintStoryContext(buildBookStoryReference(template, current)) !== source.contextFingerprint) {
          return errorResponseFromMessage('The story context changed. Generate the proposal again.', 409);
        }
      }
    } else {
      if (checkpoint.throughSegmentId !== source.previousThroughSegmentId) {
        return errorResponseFromMessage('The memory proposal is stale. Generate it again.', 409);
      }
      const processedSegments = getAssistantSegmentsThrough(current.storySegments, source.throughSegmentId);
      if (!processedSegments || fingerprintAssistantSegments(processedSegments) !== source.fingerprint) {
        return errorResponseFromMessage('The narration analyzed by this proposal changed. Generate it again.', 409);
      }
      checkpoint = { throughSegmentId: source.throughSegmentId, fingerprint: source.fingerprint };
    }

    const applied = applyMemoryPatch(currentMemory.content, operationsResult.value);
    if (!applied.ok) return errorResponseFromMessage(applied.message, 400);
    if (source.mode === 'prompt' && !diffLongTermMemory(currentMemory.content, applied.value).length) {
      return errorResponseFromMessage('No memory values changed.', 400);
    }

    const nextMemory = {
      content: applied.value,
      revision: baseRevision + 1,
      checkpoint,
      updatedAt: new Date().toISOString(),
    };
    const updated = await BookModel.findOneAndUpdate(
      {
        _id: current._id,
        ...ownership,
        updatedAt: current.updatedAt,
        ...revisionFilter(baseRevision),
      },
      { $set: { longTermMemory: nextMemory } },
      { new: true, runValidators: true },
    ).select('longTermMemory');

    if (!updated) return errorResponseFromMessage('The book changed while accepting the proposal. Generate it again.', 409);
    return NextResponse.json(normalizeLongTermMemoryState(updated.longTermMemory));
  } catch (error) {
    return errorResponse(error);
  }
}

export const PUT = guardGuestMutation(putHandler);
export const PATCH = guardGuestMutation(patchHandler);

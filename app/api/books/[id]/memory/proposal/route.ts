import { safeProviderError } from '@/lib/providerError';
import { NextResponse } from 'next/server';
import { getActor } from '@/lib/guest';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import dbConnect from '@/lib/mongodb';
import { BookModel, TemplateModel } from '@/models';
import { normalizeLongTermMemoryState } from '@/lib/bookMemory';
import { generateLongTermMemoryProposal, generatePromptMemoryProposal, MemoryGenerationError } from '@/lib/bookMemoryGeneration';
import { parseMemoryEdit } from '@/lib/bookMutationValidation';
import { buildBookStoryReference } from '@/lib/bookStoryContext';
import { getMergedTemplate } from '@/lib/mergedTemplate';
import type { Book, Template } from '@/types';

export const maxDuration = 300;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);
    const ownership = actor.filter;

    const body = await request.json().catch(() => null);
    const mode = body?.mode;
    if ((mode !== 'incremental' && mode !== 'full' && mode !== 'prompt')
      || !Number.isInteger(body?.baseRevision) || body.baseRevision < 0) {
      return errorResponseFromMessage('mode and baseRevision are required.', 400);
    }
    const edit = mode === 'prompt' ? parseMemoryEdit(body) : null;
    if (mode === 'prompt' && !edit) {
      return errorResponseFromMessage('A nonempty prompt and a boolean includeStoryContext are required.', 400);
    }

    await dbConnect();
    const { id } = await params;
    const bookDoc = await BookModel.findOne({ bookId: id, ...ownership }).lean();
    if (!bookDoc) return errorResponseFromMessage('Book not found', 404);
    const memory = normalizeLongTermMemoryState(bookDoc.longTermMemory);
    if (memory.revision !== body.baseRevision) {
      return errorResponseFromMessage('Long-term memory changed. Reload before generating a proposal.', 409);
    }

    if (edit) {
      let storyContext: string | null = null;
      if (edit.includeStoryContext) {
        const template = await getMergedTemplate(bookDoc.templateId, actor);
        if (!template) return errorResponseFromMessage('Book template not found', 404);
        storyContext = buildBookStoryReference(template, bookDoc as unknown as Book);
      }
      return NextResponse.json(await generatePromptMemoryProposal({ memory, prompt: edit.prompt, storyContext, request }));
    }

    const templateDoc = await TemplateModel.findOne({ templateId: bookDoc.templateId, ...ownership }).lean();
    if (!templateDoc) return errorResponseFromMessage('Book template not found', 404);

    const proposal = await generateLongTermMemoryProposal({
      book: { ...bookDoc, longTermMemory: memory } as unknown as Book,
      template: templateDoc as unknown as Template,
      mode,
      request,
    });
    return NextResponse.json(proposal);
  } catch (error) {
    if (error instanceof MemoryGenerationError) {
      return errorResponse(error.status >= 500 ? safeProviderError(error) : new Error(error.message), error.status);
    }
    return errorResponse(safeProviderError(error), 500);
  }
}

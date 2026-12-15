import { GUEST_STORAGE_LIMITS } from '@/lib/guestLimits';
import { NextResponse } from 'next/server';
import shortid from 'shortid';
import dbConnect from '@/lib/mongodb';
import { TemplateModel } from '@/models';
import { getActor, getOrCreateActor, getGuestWorkspace, sameOrigin, guardGuestMutation } from '@/lib/guest';
import { visibleTemplate } from '@/lib/templateVisibility';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import { validateTemplateNarrativeFields } from '@/lib/templateValidation';
import { validatePromptBuilderConfig } from '@/lib/promptBuilderConfig';
import { validateTemplateLongTermMemory } from '@/lib/templateMemory';

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor) return NextResponse.json([]);
    const ownership = actor.filter;

    await dbConnect();
    const activeOnly = new URL(request.url).searchParams.get('activeOnly') === 'true';
    const templates = await TemplateModel.find({ ...ownership, ...(activeOnly ? { isActive: { $ne: false } } : {}) });
    return NextResponse.json(templates.map((template) => visibleTemplate(template.toObject(), actor.isAdmin)));
  } catch (err) {
    return errorResponse(err);
  }
}

async function postHandler(request: Request) {
  try {
    if (!sameOrigin(request)) return errorResponseFromMessage('Invalid origin', 403);
    const actor = await getOrCreateActor();
    const ownership = actor.filter;

    const body = await request.json();
    if (!body || typeof body.name !== 'string' || !body.name.trim() || (body.imageUrl !== null && body.imageUrl !== undefined && typeof body.imageUrl !== 'string')) return errorResponseFromMessage('Invalid template fields', 400);
    if ('isPublic' in body && !actor.isAdmin) return errorResponseFromMessage('Only admins can publish templates', 403);
    if ('isPublic' in body && typeof body.isPublic !== 'boolean') return errorResponseFromMessage('isPublic must be boolean', 400);
    const narrativeFieldsResult = validateTemplateNarrativeFields(body);
    if (!narrativeFieldsResult.ok) {
      return errorResponseFromMessage(narrativeFieldsResult.message, 400);
    }
    const promptResult = validatePromptBuilderConfig(body.promptBuilder);
    if (!promptResult.ok) return errorResponseFromMessage(promptResult.message, 400);
    const memoryResult = validateTemplateLongTermMemory(body.longTermMemory);
    if (!memoryResult.ok) return errorResponseFromMessage(memoryResult.message, 400);

    await dbConnect();
    if (actor.kind === 'guest' && await TemplateModel.countDocuments({ guestId: actor.guestId }) >= GUEST_STORAGE_LIMITS.templates) return errorResponseFromMessage('Guest template limit reached', 429);
    const templateId = shortid.generate();
    const normalizedBody = {
      name: body.name,
      storyBackground: narrativeFieldsResult.value.storyBackground,
      writingStyle: narrativeFieldsResult.value.writingStyle,
      starterOutline: narrativeFieldsResult.value.starterOutline,
      longTermMemory: memoryResult.value,
      imageUrl: body.imageUrl ?? null,
      promptBuilder: promptResult.value,
      isPublic: actor.isAdmin ? body.isPublic === true : false,
    };
    const expiresAt = actor.kind === 'guest' ? { expiresAt: (await getGuestWorkspace())!.expiresAt } : {};
    const template = await TemplateModel.create({
      ...normalizedBody,
      templateId,
      ...ownership,
      ...expiresAt
    });
    return NextResponse.json(visibleTemplate(template.toObject(), actor.isAdmin), { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}

export const POST = guardGuestMutation(postHandler);

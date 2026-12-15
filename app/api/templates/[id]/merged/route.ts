import { NextResponse } from 'next/server';
import { getActor } from '@/lib/guest';
import { getMergedTemplate } from '@/lib/mergedTemplate';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const { id } = await params;
    const template = await getMergedTemplate(id, actor);
    if (!template) {
      return errorResponseFromMessage('Template not found', 404);
    }
    return NextResponse.json(template);
  } catch (err) {
    return errorResponse(err);
  }
}

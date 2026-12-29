import { NextResponse } from 'next/server';
import { getActor, sameOrigin } from '@/lib/guest';
import { getDynamicAiEndpoint } from '@/lib/aiEndpointDynamic';
import { errorResponseFromMessage } from '@/lib/apiError';
import { safeProviderError } from '@/lib/providerError';
import { reserveTrial } from '@/lib/trial';
import {
  parseGeneratedTemplate,
  parseTemplateGenerationRequest,
  templateGenerationPrompt,
  templateGenerationSchema,
} from '@/lib/templateGeneration';

export const maxDuration = 120;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return errorResponseFromMessage('Invalid origin', 403);
  try {
    if (!await getActor()) return errorResponseFromMessage('Unauthorized', 401);
    const input = parseTemplateGenerationRequest(await request.json().catch(() => null));
    if (!input) return errorResponseFromMessage('Enter a story idea and valid generation options.', 400);

    const { endpoint, generationProfiles, trialFunded } = await getDynamicAiEndpoint();
    request.signal.throwIfAborted();
    if (trialFunded) {
      const reservation = await reserveTrial(request, 'text', 1);
      if (!reservation.ok) return errorResponseFromMessage(reservation.message, reservation.status);
    }

    const output = await endpoint.chatObjectFull<unknown>(
      templateGenerationPrompt(input),
      [{ role: 'user', content: input.idea }],
      generationProfiles.templateGenerator,
      templateGenerationSchema(input),
      { name: 'story_template', description: 'A fiction template for starting a new book.' },
      request.signal,
    );
    const draft = parseGeneratedTemplate(output, input);
    if (!draft) return errorResponseFromMessage('The model returned an incomplete template. Try generating again.', 502);
    return NextResponse.json(draft);
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return errorResponseFromMessage(safeProviderError(error).message, 502);
  }
}

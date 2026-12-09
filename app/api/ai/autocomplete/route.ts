import { NextResponse } from 'next/server';
import { getActor, sameOrigin } from '@/lib/guest';
import { getActorGenerationSettings } from '@/lib/actorSettings';
import { createConfiguredAiEndpoint } from '@/lib/aiEndpointDynamic';
import { getAutocompleteKey } from '@/lib/autocompleteSettings';
import {
  parseAutocompleteRequest,
  type AutocompleteResponse,
} from '@/lib/autocomplete';
import { errorResponseFromMessage } from '@/lib/apiError';
import { safeProviderError } from '@/lib/providerError';
import { BookModel } from '@/models';
import { getDefaultModelPayload } from '@/lib/modelPayload';
import { AutocompleteGenerationError, generateAutocomplete } from '@/lib/autocompleteGeneration';

export const maxDuration = 30;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return errorResponseFromMessage('Invalid origin', 403);

  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const input = parseAutocompleteRequest(await request.json().catch(() => null));
    if (!input) return errorResponseFromMessage('Invalid autocomplete request.', 400);

    const settings = await getActorGenerationSettings(actor);
    const model = settings.autocompleteModel;
    if (!model) return errorResponseFromMessage('Autocomplete is off.', 403);
    const apiKey = getAutocompleteKey(actor, settings);
    if (!apiKey) return errorResponseFromMessage('Configure an API key for the autocomplete provider.', 403);

    const book = await BookModel.exists({ bookId: input.bookId, ...actor.filter });
    if (!book) return errorResponseFromMessage('Book not found', 404);

    request.signal.throwIfAborted();
    const endpoint = createConfiguredAiEndpoint(model, apiKey, false, settings.autocompletePayload);
    const suffix = await generateAutocomplete(endpoint, settings.autocompletePayload ?? getDefaultModelPayload(model), input.before, input.after, request.signal);
    return NextResponse.json<AutocompleteResponse>({ suffix });
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof AutocompleteGenerationError) return errorResponseFromMessage(error.message, 502);
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) {
      return errorResponseFromMessage('Autocomplete timed out. Try again or select a faster model.', 504);
    }
    return errorResponseFromMessage(safeProviderError(error).message, 502);
  }
}

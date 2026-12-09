import type { AiEndpoint } from '@/lib/aiEndpointDynamic';
import type { ModelPayloadShape } from '@/types';
import { autocompleteSystemMessage, getAutocompleteProfile, normalizeAutocompleteSuffix } from '@/lib/autocomplete';

const messages = {
  output_limit: 'Autocomplete ran out of output tokens before producing text. Try a model with less reasoning.',
  filtered: 'The provider could not return an autocomplete suggestion for this text.',
  no_suggestion: 'The model did not return a usable autocomplete suggestion during the test.',
} as const;

/** Only fixed, safe messages cross the route boundary; provider payloads stay private. */
export class AutocompleteGenerationError extends Error {
  constructor(readonly code: keyof typeof messages) { super(messages[code]); }
}

/** Shared by the editor endpoint and Save & Test, including the same prompt and budget. */
export async function generateAutocomplete(
  endpoint: Pick<AiEndpoint, 'chatCompletionFull'>,
  shape: ModelPayloadShape,
  before: string,
  after: string,
  signal: AbortSignal,
): Promise<string> {
  let finishReason: string | undefined;
  const text = await endpoint.chatCompletionFull(
    autocompleteSystemMessage,
    [{ role: 'user', content: `<document>\n${before}<CURSOR/>${after}\n</document>` }],
    getAutocompleteProfile(shape),
    { abortSignal: signal, allowEmpty: true, onFinish: result => { finishReason = result.finishReason; } },
  );
  signal.throwIfAborted();
  if (finishReason === 'content-filter' || finishReason === 'error') throw new AutocompleteGenerationError('filtered');
  if (!text.trim() && finishReason === 'length') throw new AutocompleteGenerationError('output_limit');
  return normalizeAutocompleteSuffix(text, before, after);
}

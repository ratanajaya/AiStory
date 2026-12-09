import { expect, it, vi } from 'vitest';
import { AutocompleteGenerationError, generateAutocomplete } from '@/lib/autocompleteGeneration';

it('uses the full autocomplete prompt, cursor context, signal, and reasoning budget', async () => {
  const signal = new AbortController().signal;
  const chatCompletionFull = vi.fn().mockResolvedValue(' the hidden compartment.');
  expect(await generateAutocomplete({ chatCompletionFull }, { allowTemperature: true }, 'She opens', ' The end.', signal)).toBe(' the hidden compartment.');
  expect(chatCompletionFull).toHaveBeenCalledWith(expect.stringContaining('inline autocomplete'),
    [{ role: 'user', content: '<document>\nShe opens<CURSOR/> The end.\n</document>' }],
    expect.objectContaining({ maxOutputTokens: 4080, timeoutMs: 30000, maxRetries: 0 }),
    expect.objectContaining({ abortSignal: signal, allowEmpty: true, onFinish: expect.any(Function) }));
});

it.each(['length', 'content-filter', 'error'])('rejects empty %s results instead of treating them as no suggestion', async finishReason => {
  const chatCompletionFull = vi.fn().mockImplementation(async (_system, _messages, _profile, options) => {
    options.onFinish({ finishReason });
    return '';
  });
  await expect(generateAutocomplete({ chatCompletionFull }, { allowTemperature: true }, 'She opens', '', new AbortController().signal)).rejects.toBeInstanceOf(AutocompleteGenerationError);
});

it('allows intentional empty completions and usable text that reached its limit', async () => {
  const chatCompletionFull = vi.fn().mockImplementationOnce(async (_s, _m, _p, options) => { options.onFinish({ finishReason: 'stop' }); return ''; })
    .mockImplementationOnce(async (_s, _m, _p, options) => { options.onFinish({ finishReason: 'length' }); return ' the chest'; });
  const complete = () => generateAutocomplete({ chatCompletionFull }, { allowTemperature: true }, 'She opens', '', new AbortController().signal);
  expect(await complete()).toBe('');
  expect(await complete()).toBe(' the chest');
});

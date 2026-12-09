import { describe, expect, it } from 'vitest';
import { autocompleteProfile, getAutocompleteProfile, normalizeAutocompleteSuffix, parseAutocompleteRequest } from '@/lib/autocomplete';

describe('autocomplete requests', () => {
  it('accepts cursor context and legacy drafts, including short manual requests', () => {
    expect(parseAutocompleteRequest({ bookId: 'b1', before: 'hel', after: ' world' })).toEqual({ bookId: 'b1', before: 'hel', after: ' world' });
    expect(parseAutocompleteRequest({ bookId: 'b1', draftTail: 'Hello' })).toEqual({ bookId: 'b1', before: 'Hello', after: '' });
  });
  it.each([
    null, [], {}, { bookId: ' ', before: 'Hello', after: '' },
    { bookId: 'b1', before: ' ', after: '' }, { bookId: 'b1', before: 'Hello' },
    { bookId: 'b1', before: 'a'.repeat(4001), after: '' },
    { bookId: 'b1', before: 'Hello', after: 'a'.repeat(1001) },
    { bookId: 'b1', before: null, after: '', draftTail: 'Do not fall back' },
  ])('rejects malformed or oversized input %j', value => expect(parseAutocompleteRequest(value)).toBeNull());
});

it('adds reasoning headroom without changing the shared profile', () => {
  expect(getAutocompleteProfile({ allowTemperature: true }).maxOutputTokens).toBe(4080);
  expect(getAutocompleteProfile({ allowTemperature: true, reasoning: 'openai-none' }).maxOutputTokens).toBe(80);
  expect(getAutocompleteProfile({ allowTemperature: false }).maxOutputTokens).toBe(4080);
  expect(getAutocompleteProfile({ allowTemperature: true, reasoning: 'together-enabled' }).maxOutputTokens).toBe(4080);
  expect(autocompleteProfile).toMatchObject({ maxOutputTokens: 80, timeoutMs: 30_000, maxRetries: 0 });
});

it('cleans completion output and preserves word finishing and Unicode boundaries', () => {
  expect(normalizeAutocompleteSuffix('lo world', 'hel')).toBe('lo world');
  expect(normalizeAutocompleteSuffix('" and leaves."', 'Mara waits')).toBe(' and leaves.');
  expect(normalizeAutocompleteSuffix(' and leaves.\nMore', 'Mara waits')).toBe(' and leaves.');
  expect(normalizeAutocompleteSuffix(' and leaves.', 'Mara waits ')).toBe('and leaves.');
  expect(normalizeAutocompleteSuffix(' quick brown fox', 'The', ' fox jumps')).toBe(' quick brown');
  expect(normalizeAutocompleteSuffix(' world', 'Hello', ' world')).toBe('');
  expect(normalizeAutocompleteSuffix('Mara waits and leaves', 'Mara waits')).toBe('');
  for (const text of ['[NO SUGGESTION]', '   ', '```text\nwrong\n```', '\nnew line']) expect(normalizeAutocompleteSuffix(text, 'Mara waits')).toBe('');
  expect(Array.from(normalizeAutocompleteSuffix(' ' + '🙂'.repeat(300), 'Mara waits'))).toHaveLength(240);
});

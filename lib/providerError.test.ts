import { describe, expect, it } from 'vitest';
import { readProviderErrorMessage } from '@/lib/providerError';

describe('provider error messages', () => {
  it.each([
    { error: { message: 'The model requires a dedicated endpoint.' } },
    { error: 'The model requires a dedicated endpoint.' },
    { message: 'The model requires a dedicated endpoint.' },
  ])('reads common message envelopes: %j', async body => {
    expect(await readProviderErrorMessage(Response.json(body), 'api-key')).toBe('The model requires a dedicated endpoint.');
  });

  it('redacts submitted keys, bearer tokens, and masked OpenAI keys', async () => {
    const response = Response.json({ error: { message: 'Rejected together-secret twice: together-secret. Authorization: Bearer other-secret; key sk-proj-part****end.',
      stack: 'private stack', headers: { Authorization: 'Bearer private-token' } } });
    expect(await readProviderErrorMessage(response, 'together-secret')).toBe('Rejected [REDACTED] twice: [REDACTED]. Authorization: Bearer [REDACTED] key [REDACTED].');
  });

  it.each([null, [], { error: {} }, { error: { message: 1 } }, { message: ' ' }])('ignores missing or malformed messages: %j', async body => {
    expect(await readProviderErrorMessage(Response.json(body), 'api-key')).toBeNull();
  });

  it.each(['<html>proxy error</html>', '{', 'unstructured response'])('does not expose unstructured response bodies: %s', async body => {
    expect(await readProviderErrorMessage(new Response(body), 'api-key')).toBeNull();
  });

  it('redacts before bounding the returned message', async () => {
    const message = `${'x'.repeat(1990)}secret-api-key`;
    const result = await readProviderErrorMessage(Response.json({ message }), 'secret-api-key');
    expect(result).not.toContain('secret');
    expect(result?.length).toBeLessThanOrEqual(2000);
  });
});

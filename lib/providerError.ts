// Unparsed provider errors can contain request headers, prompts, and raw bodies.
export function safeProviderError(error: unknown): Error {
  const candidate = error as { statusCode?: number; status?: number } | null;
  const status = candidate?.statusCode ?? candidate?.status;
  const message = status === 401 || status === 403
    ? 'The provider rejected the API key. Replace it in Use your own API key and try again.'
    : status === 402 || status === 429
      ? 'The provider has reached a billing or usage limit. Check your provider credits and limits, then try again.'
      : 'Generation failed. Check your provider API key, billing, model access, and usage limits, then try again.';
  return new Error(message);
}

// Forward only the provider's message, never its full response or request details.
export async function readProviderErrorMessage(response: Response, apiKey: string): Promise<string | null> {
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const payload = body as Record<string, unknown>;
  const error = payload.error;
  const message = error && typeof error === 'object' && 'message' in error
    ? error.message
    : typeof error === 'string' ? error : payload.message;
  if (typeof message !== 'string' || !message.trim()) return null;
  // Providers sometimes echo the submitted key or a masked OpenAI key in messages.
  const redacted = (apiKey ? message.replaceAll(apiKey, '[REDACTED]') : message)
    .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[\w*-]+/g, '[REDACTED]');
  return redacted.trim().slice(0, 2000);
}

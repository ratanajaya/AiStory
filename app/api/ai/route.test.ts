import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultGenerationProfiles } from '@/lib/generationProfiles';

const mocks = vi.hoisted(() => ({ getDynamicAiEndpoint: vi.fn(), reserve: vi.fn() }));
vi.mock('@/lib/guest', () => ({ getActor: async () => ({ kind: 'user', ownerEmail: 'test@example.com' }) }));
vi.mock('@/lib/trial', () => ({ reserveTrial: mocks.reserve }));
vi.mock('@/lib/aiEndpointDynamic', () => ({ getDynamicAiEndpoint: mocks.getDynamicAiEndpoint }));

import { POST } from './route';

describe('POST /api/ai stream metadata', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.reserve.mockResolvedValue({ ok: true });
    mocks.getDynamicAiEndpoint.mockResolvedValue({ endpoint: { chatCompletionFull: vi.fn(async () => 'OK') }, generationProfiles: getDefaultGenerationProfiles(), selectedLlm: { service: 'together', model: 'org/model-v2' }, trialFunded: false });
  });
  it('rejects the removed generator before resolving a provider or charging the trial', async () => {
    const response = await POST(new Request('http://localhost/api/ai', {
      method: 'POST', body: JSON.stringify({ feature: 'outlineIdeaGenerator', messages: [{ role: 'user', content: 'Idea' }] }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { message: 'feature is required and must be supported' } });
    expect(mocks.getDynamicAiEndpoint).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it.each(['together', 'openAi', 'refuseless'])('returns resolved %s metadata while keeping plain-text chunks', async service => {
    mocks.getDynamicAiEndpoint.mockResolvedValue({
      endpoint: {
        chatStreamFull: vi.fn(async (
          _system: unknown,
          _messages: unknown,
          _profile: unknown,
          onChunk: (chunk: string) => void,
        ) => {
          onChunk('First ');
          onChunk('part');
        }),
      },
      generationProfiles: getDefaultGenerationProfiles(),
      selectedLlm: { service, model: 'org/model-v2' },
      trialFunded: false,
    });

    const response = await POST(new Request('http://localhost/api/ai', {
      method: 'POST',
      body: JSON.stringify({ feature: 'narration', messages: [{ role: 'user', content: 'Write' }] }),
    }));

    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('X-AI-Service')).toBe(service);
    expect(decodeURIComponent(response.headers.get('X-AI-Model') ?? '')).toBe('org/model-v2');
    expect(await response.text()).toBe('First part');
  });

  it('streams a chat follow-up beyond 64 KiB using the default profile and one trial reservation', async () => {
    const generationProfiles = getDefaultGenerationProfiles();
    const chatStreamFull = vi.fn(async (
      _system: unknown,
      _messages: unknown,
      _profile: unknown,
      onChunk: (chunk: string) => void,
    ) => onChunk('Develop the second idea.'));
    mocks.getDynamicAiEndpoint.mockResolvedValue({
      endpoint: { chatStreamFull }, generationProfiles,
      selectedLlm: { service: 'openAi', model: 'selected-model' }, trialFunded: true,
    });
    const messages = [
      { role: 'user', content: 'What are some possible next steps?' },
      { role: 'assistant', content: 'Here are two directions.' },
      { role: 'user', content: `${'界'.repeat(22_000)}\n\nTell me more about the second one.` },
    ];
    const request = new Request('http://localhost/api/ai', {
      method: 'POST', body: JSON.stringify({ feature: 'default', systemMessage: 'Discuss the book.', messages }),
    });

    const response = await POST(request);
    expect(response.headers.get('X-AI-Model')).toBe('selected-model');
    expect(await response.text()).toBe('Develop the second idea.');
    expect(mocks.reserve).toHaveBeenCalledExactlyOnceWith(request, 'text', 1);
    expect(chatStreamFull).toHaveBeenCalledExactlyOnceWith('Discuss the book.', messages, generationProfiles.default, expect.any(Function));
  });

  it('does not charge the trial when a personal key funds the selected provider', async () => {
    const response = await POST(new Request('http://localhost/api/ai', { method: 'POST', body: JSON.stringify({ feature: 'default', stream: false, messages: [{ role: 'user', content: 'Hi' }] }) }));
    expect(response.status).toBe(200);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('rejects an exhausted trial before invoking the provider', async () => {
    mocks.getDynamicAiEndpoint.mockResolvedValue({ endpoint: { chatCompletionFull: vi.fn() }, generationProfiles: getDefaultGenerationProfiles(), selectedLlm: { service: 'together', model: 'org/model-v2' }, trialFunded: true });
    mocks.reserve.mockResolvedValue({ ok: false, status: 429, message: 'Free trial exhausted. Add your own API key to continue.' });
    const response = await POST(new Request('http://localhost/api/ai', { method: 'POST', body: JSON.stringify({ feature: 'default', stream: false, messages: [{ role: 'user', content: 'Hi' }] }) }));
    expect(response.status).toBe(429);
    expect((await mocks.getDynamicAiEndpoint.mock.results[0].value).endpoint.chatCompletionFull).not.toHaveBeenCalled();
  });
});

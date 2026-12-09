import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTtsModels, normalizeOpenAiTtsModels, normalizeTogetherTtsModels } from './ttsCatalog';

afterEach(() => vi.unstubAllGlobals());
describe('TTS catalogs', () => {
  it('filters OpenAI speech models and restricts legacy voices', () => {
    const models = normalizeOpenAiTtsModels({ data: ['tts-1', 'gpt-4o-mini-tts', 'gpt-4o-mini-tts-2025-12-15', 'gpt-4o', 'whisper-1', 'tts-1', null].map(id => ({ id })) });
    expect(models.map(model => model.id)).toEqual(['tts-1', 'gpt-4o-mini-tts', 'gpt-4o-mini-tts-2025-12-15']);
    expect(models[0].voices.some(voice => voice.id === 'marin')).toBe(false);
    expect(models[1].voices.some(voice => voice.id === 'marin')).toBe(true);
  });
  it('uses Together IDs for synthesis, names for labels, and ignores invalid records', () => {
    expect(normalizeTogetherTtsModels({ data: [null, {}, { model: 'empty', voices: [] },
      { model: 'cartesia/sonic', voices: [{ id: 'uuid', name: 'Narrator' }, { id: 'uuid', name: 'Narrator' }, {}] },
      { model: 'hexgrad/Kokoro-82M', voices: [{ name: 'af_heart' }, { name: 'af_nicole' }] },
    ] }, [
      { id: 'cartesia/sonic', type: 'audio', display_name: 'Cartesia Sonic' },
      { id: 'hexgrad/Kokoro-82M', type: 'audio' },
    ])).toEqual([
      { id: 'cartesia/sonic', label: 'Cartesia Sonic', voices: [{ id: 'uuid', label: 'Narrator' }], defaultVoice: 'uuid' },
      { id: 'hexgrad/Kokoro-82M', label: 'hexgrad/Kokoro-82M', voices: [{ id: 'af_heart', label: 'af_heart' }, { id: 'af_nicole', label: 'af_nicole' }], defaultVoice: 'af_nicole' },
    ]);
  });
  it('excludes dedicated-only, unknown, and non-audio models without using running or pricing', () => {
    const voices = ['free-speech', 'minimax/speech-2.8-turbo', 'chat', 'unknown', 'no-voices'].map(model => ({
      model, voices: model === 'no-voices' ? [] : [{ name: 'narrator' }],
    }));
    const models = normalizeTogetherTtsModels(voices, [null, {},
      { id: 'free-speech', type: 'audio', running: false, pricing: { input: 0 } },
      { id: 'chat', type: 'chat' }, { id: 'no-voices', type: 'audio' },
    ]);
    expect(models.map(model => model.id)).toEqual(['free-speech']);
    expect(normalizeTogetherTtsModels(voices, undefined)).toEqual([]);
  });
  it('joins the live serverless catalog with voices using the same credentials and abort signal', async () => {
    const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>().mockImplementation(async url => url.endsWith('/voices')
      ? Response.json({ data: [
        { model: 'hexgrad/Kokoro-82M', voices: [{ name: 'af_nicole' }] },
        { model: 'minimax/speech-2.8-turbo', voices: [{ name: 'English_CalmWoman' }] },
      ] })
      : Response.json([{ id: 'hexgrad/Kokoro-82M', type: 'audio', display_name: 'Kokoro 82M', running: false }]));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    expect(await fetchTtsModels('together', 'key', controller.signal)).toEqual([
      { id: 'hexgrad/Kokoro-82M', label: 'Kokoro 82M', defaultVoice: 'af_nicole', voices: [{ id: 'af_nicole', label: 'af_nicole' }] },
    ]);
    expect(fetch.mock.calls.map(call => call[0])).toEqual([
      'https://api.together.xyz/v1/voices', 'https://api.together.xyz/v1/models?serverless=true',
    ]);
    for (const [, options] of fetch.mock.calls) {
      expect(options).toMatchObject({ headers: { Authorization: 'Bearer key' }, cache: 'no-store', signal: expect.any(AbortSignal) });
    }
    controller.abort();
    for (const [, options] of fetch.mock.calls) expect((options.signal as AbortSignal).aborted).toBe(true);
  });
  it.each(['voices', 'models'])('rejects when the %s catalog fails instead of returning an unfiltered list', async failingCatalog => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => url.includes(`/${failingCatalog}`)
      ? Response.json({ error: { message: 'Catalog temporarily unavailable.' } }, { status: 503 })
      : Response.json([])));
    await expect(fetchTtsModels('together', 'key')).rejects.toMatchObject({ message: 'Catalog temporarily unavailable.', status: 502 });
  });
  it('requires credentials and never exposes upstream error bodies', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('secret upstream body', { status: 401 })); vi.stubGlobal('fetch', fetch);
    await expect(fetchTtsModels('openAi', ' ')).rejects.toThrow('not configured');
    expect(fetch).not.toHaveBeenCalled();
    await expect(fetchTtsModels('openAi', 'key')).rejects.toMatchObject({ message: 'TTS catalog request failed', statusCode: 401 });
    expect(fetch).toHaveBeenCalledWith('https://api.openai.com/v1/models', expect.objectContaining({ cache: 'no-store', headers: { Authorization: 'Bearer key' } }));
  });
  it.each(['openAi', 'together'] as const)('forwards %s catalog error messages with credential redaction', async service => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => Response.json({ error: {
      message: 'Invalid API key: private-key', stack: 'private stack',
    } }, { status: 401 })));
    await expect(fetchTtsModels(service, 'private-key')).rejects.toMatchObject({
      message: 'Invalid API key: [REDACTED]', status: 502,
    });
  });
});

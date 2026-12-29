import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookModel } from '@/models';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { GET } from '../route';
import { POST } from './proposal/route';
import { PATCH } from './route';

const mocks = vi.hoisted(() => ({
  actor: vi.fn(), template: vi.fn(), ai: vi.fn(), generate: vi.fn(), reserve: vi.fn(),
}));
vi.mock('@/lib/mongodb', () => ({ default: vi.fn() }));
vi.mock('@/lib/guest', () => ({ getActor: mocks.actor, guardGuestMutation: (handler: unknown) => handler }));
vi.mock('@/lib/mergedTemplate', () => ({ getMergedTemplate: mocks.template }));
vi.mock('@/lib/aiEndpointDynamic', () => ({ getDynamicAiEndpoint: mocks.ai }));
vi.mock('@/lib/trial', () => ({ reserveTrial: mocks.reserve }));

const params = { params: Promise.resolve({ id: 'book' }) };
const actor = { kind: 'guest', filter: { guestId: 'guest-1' } };
const request = (method: string, body: unknown) => new Request('http://localhost/api/books/book/memory', {
  method, body: JSON.stringify(body),
});
const propose = (prompt: string, includeStoryContext = false) => POST(request('POST', {
  mode: 'prompt', prompt, includeStoryContext, baseRevision: 0, ownerEmail: 'ignored@example.com',
}), params);
const accept = (body: unknown) => PATCH(request('PATCH', body), params);
const character = (title: string, attributes: Record<string, string>) => ({ title, category: 'character', attributes });
const josh = { op: 'add', path: '/entries/josh', value: character('Josh', { occupation: 'Blacksmith' }) };

function setupBook() {
  const book = new BookModel({
    bookId: 'book', guestId: 'guest-1', templateId: 'template', updatedAt: new Date(),
    longTermMemory: createEmptyLongTermMemoryState(),
  }).toObject();
  // Keep Mongoose casting and serialization in the loop, including empty attributes.
  const read = vi.spyOn(BookModel.collection, 'findOne').mockImplementation(async () => book);
  const write = vi.spyOn(BookModel.collection, 'findOneAndUpdate').mockImplementation(async (_filter, update) => {
    if (Array.isArray(update)) throw new Error('Unexpected pipeline update');
    Object.assign(book, update.$set);
    return book;
  });
  return { book, read, write };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue(actor);
  mocks.ai.mockResolvedValue({ endpoint: { chatObjectFull: mocks.generate }, generationProfiles: {}, trialFunded: false });
  mocks.generate.mockResolvedValue({ operations: [josh] });
});
afterEach(() => vi.restoreAllMocks());

describe('prompt memory edits', () => {
  it('adds a new character before narration and only writes on acceptance', async () => {
    const { read, write } = setupBook();
    const proposal = await (await propose('Add Josh, a blacksmith')).json();
    expect(proposal).toEqual({ baseRevision: 0, operations: [josh], source: { mode: 'prompt', contextFingerprint: null } });
    expect(read).toHaveBeenCalledWith({ bookId: 'book', guestId: 'guest-1' }, expect.anything());
    expect(write).not.toHaveBeenCalled();
    expect(mocks.template).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect((await accept(proposal)).status).toBe(200);
    expect(write.mock.calls[0][0]).toMatchObject({ guestId: 'guest-1', updatedAt: expect.any(Date) });
    expect((await accept(proposal)).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('keeps custom data and the checkpoint when removing even the last attribute, including after reload', async () => {
    const { book } = setupBook();
    const checkpoint = { throughSegmentId: 'older', fingerprint: 'previous-scan' };
    book.longTermMemory.checkpoint = checkpoint;
    book.storySegments = [{ id: 'later', role: 'assistant', content: 'Private prose' }];
    const city = { category: 'place', title: 'City', attributes: { weather: 'Rain' } };
    book.longTermMemory.content.entries = {
      a: character('A', { clothing: 'coat', hobby: 'chess' }), b: character('B', { clothing: 'hat' }), city,
    };
    mocks.generate.mockResolvedValue({ operations: ['a', 'b'].map(id => ({
      op: 'remove', path: `/entries/${id}/attributes/clothing`,
    })) });
    const instruction = 'Remove clothing from every character';
    const proposal = await (await propose(instruction)).json();
    expect(JSON.parse(mocks.generate.mock.calls[0][1][0].content)).toEqual({ instruction, memory: book.longTermMemory.content });
    expect((await accept(proposal)).status).toBe(200);
    const reloaded = await (await GET(new Request('http://localhost/api/books/book'), params)).json();
    expect(reloaded.longTermMemory).toMatchObject({
      revision: 1, checkpoint,
      content: { entries: { a: character('A', { hobby: 'chess' }), b: character('B', {}), city } },
    });
    expect(reloaded.longTermMemory.content.entries.b.attributes).toEqual({});
  });

  it('checks the rendered narration context on acceptance and ignores changes to excluded prose', async () => {
    const { book, write } = setupBook();
    book.longTermMemory.content.entries = { orc: character('Orc', { appearance: 'Red' }) };
    book.chapters = [{ id: 'ch', title: 'Arrival', summary: 'Orcs land.' }];
    book.segmentSummaries = [{ id: 's', content: 'They unmask.' }];
    book.storySegments = [
      { id: '1', role: 'assistant', chapterId: 'ch', content: 'Old chapter' },
      { id: '2', role: 'assistant', segmentSummaryId: 's', content: 'Summarized text' },
      { id: '3', role: 'user', content: 'Outline' },
      { id: '4', role: 'assistant', content: 'An orc has blue skin.' },
      { id: '5', role: 'assistant', content: 'Hidden', excludeFromPrevStory: true },
    ];
    mocks.template.mockResolvedValue({
      storyBackground: 'Port', promptBuilder: { narration1: '{background} {previousChapters} {currentChapter}' },
    });
    mocks.generate.mockResolvedValue({ operations: [{ op: 'replace', path: '/entries/orc/attributes/appearance', value: 'Blue' }] });
    const proposal = await (await propose('Fix the orc’s appearance', true)).json();
    expect(mocks.template).toHaveBeenCalledWith('template', actor);
    const input = JSON.parse(mocks.generate.mock.calls[0][1][0].content);
    expect(input.storyContext.replace(/\s+/g, ' ')).toMatch(/Port.*ARRIVAL.*Orcs land.*They unmask.*blue skin/);
    expect(input.storyContext).not.toMatch(/Old chapter|Summarized text|Outline|Hidden|long_term_memory/);
    expect(input.memory).toEqual(book.longTermMemory.content);
    book.chapters[0].summary = 'Changed';
    expect((await accept(proposal)).status).toBe(409);
    expect(write).not.toHaveBeenCalled();
    book.chapters[0].summary = 'Orcs land.';
    book.storySegments[4].content = 'Still excluded';
    const response = await accept(proposal);
    expect(response.status).toBe(200);
    expect((await response.json()).content.entries.orc.attributes.appearance).toBe('Blue');
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });

  it('rejects unauthorized and malformed edits before looking up private data or spending a trial', async () => {
    const { read } = setupBook();
    mocks.actor.mockResolvedValueOnce(null);
    expect((await propose('Add Josh')).status).toBe(401);
    expect((await propose('  ')).status).toBe(400);
    expect((await POST(request('POST', {
      mode: 'prompt', prompt: 'edit', includeStoryContext: 'false', baseRevision: 0,
    }), params)).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
    expect(mocks.ai).not.toHaveBeenCalled();
  });

  it('stops before generation on an exhausted trial and rejects invalid AI output without writing', async () => {
    const { write } = setupBook();
    mocks.ai.mockResolvedValue({ endpoint: { chatObjectFull: mocks.generate }, generationProfiles: {}, trialFunded: true });
    mocks.reserve.mockResolvedValueOnce({ ok: false, status: 429, message: 'Trial exhausted' }).mockResolvedValue({ ok: true });
    expect((await propose('Edit')).status).toBe(429);
    expect(mocks.generate).not.toHaveBeenCalled();
    mocks.generate.mockResolvedValue({ operations: [{ op: 'remove', path: '/schemaVersion' }] });
    expect((await propose('Edit')).status).toBe(502);
    expect(mocks.reserve).toHaveBeenCalledTimes(2);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });
});

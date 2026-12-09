/** @vitest-environment jsdom */

import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AiStreamHandlers } from '@/lib/aiStreamClient';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import type { Book, Template } from '@/types';

const mocks = vi.hoisted(() => ({
  fetcher: vi.fn(),
  streamAiRequest: vi.fn(),
  showAlert: vi.fn(),
  readInput: vi.fn(),
}));

vi.mock('@/components/FetcherProvider', () => ({ useFetcher: () => ({ fetcher: mocks.fetcher }) }));
vi.mock('@/components/AlertBox', () => ({ useAlert: () => ({ showAlert: mocks.showAlert }) }));
vi.mock('@/lib/aiStreamClient', () => ({
  streamAiRequest: mocks.streamAiRequest,
  AiStreamError: class AiStreamError extends Error {},
}));
vi.mock('react-resizable-panels', () => ({
  Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PanelResizeHandle: () => null,
}));
vi.mock('@/app/book/_components/useInputPanel', () => ({
  default: () => ({ element: null, getUserInput: mocks.readInput, flushDraft: async () => {} }),
}));
vi.mock('@/app/book/_components/useDebugPanel', () => ({ default: () => ({ element: null }) }));
vi.mock('@/app/book/_components/SegmentDisplay', () => ({
  default: ({ segment, onRedoNarration, onUpdateSegment, isLastMessage }: {
    segment: import('@/types').StorySegment;
    onRedoNarration: (id: string) => void;
    onUpdateSegment: (segment: import('@/types').StorySegment) => Promise<boolean>;
    isLastMessage: boolean;
  }) => <div data-testid={`segment-${segment.id}`}>
    {segment.content}
    {segment.role === 'assistant' && isLastMessage &&
      <button onClick={() => onRedoNarration(segment.id)}>Redo</button>}
    {segment.role === 'user' && <button onClick={() => void onUpdateSegment({ ...segment, content: 'Edited direction' })}>Edit source</button>}
  </div>,
}));
vi.mock('@/app/book/_components/SegmentCandidateDisplay', () => ({
  default: ({ candidate, onTryAgain, onAccept, onReject, onSelectContent, disabled }: {
    candidate: { versions: { content: string; narrationModel: { model: string } | null }[]; selectedContentIndex: number; narrationMode?: string };
    onTryAgain: () => void;
    onAccept: () => void;
    onReject: () => void;
    onSelectContent: (index: number) => void;
    disabled: boolean;
  }) => <div data-testid="candidate">
    <span>{candidate.versions[candidate.selectedContentIndex]?.content}</span>
    <span>{candidate.versions[candidate.selectedContentIndex]?.narrationModel?.model}</span>
    <span data-testid="candidate-mode">{candidate.narrationMode}</span>
    {candidate.versions.map((_, index) =>
      <button key={index} onClick={() => onSelectContent(index)}>Version {index + 1}</button>)}
    <button onClick={onTryAgain} disabled={disabled}>Try Again</button>
    <button onClick={onAccept} disabled={disabled}>Accept</button>
    <button onClick={onReject} disabled={disabled}>Reject</button>
  </div>,
}));

vi.mock('@/app/book/_components/BookAudioControl', () => ({ default: () => null }));
vi.mock('@/app/book/_components/BookNameEditor', () => ({ default: () => null }));
vi.mock('@/app/book/_components/ChapterDisplay', () => ({ default: () => null }));
vi.mock('@/app/book/_components/StatusBar', () => ({ default: () => null }));
vi.mock('@/app/book/_components/SegmentEnhancerModal', () => ({ default: () => null }));
vi.mock('@/app/book/_components/SegmentSummarizerModal', () => ({ default: () => null }));
vi.mock('@/app/book/_components/ChapterWrapperModal', () => ({ default: () => null }));
vi.mock('@/app/book/_components/LongTermMemoryModal', () => ({ default: () => null }));

import BookPage from './page';

const book: Book = {
  bookId: 'book-1',
  name: 'Book',
  templateId: 'template-1',
  ownerEmail: 'owner@example.com',
  storySegments: [
    { id: 'prior', role: 'assistant', day: 0, content: 'Earlier story' },
    { id: 'user-1', role: 'user', day: 0, content: 'OUTLINE: Continue' },
    {
      id: 'assistant-1', role: 'assistant', day: 0, content: 'Original story',
      toSummarize: true,
      narrationModel: { service: 'openAi', model: 'old-model' },
    },
  ],
  segmentSummaries: [],
  chapters: [],
  longTermMemory: createEmptyLongTermMemoryState(),
};

const template = {
  templateId: 'template-1',
  name: 'Template',
  ownerEmail: 'owner@example.com',
  storyBackground: 'Background',
  writingStyle: 'Style',
  imageUrl: null,
  promptBuilder: {
    narration1: '{currentChapter}', narration2: '{textboxInput}', narrationSystem: 'System',
    enhancer: null, enhancerSystem: null, segmentSummarizer: null,
    segmentSummarizerSystem: null, chapterSummarizer: null,
    chapterSummarizerSystem: null,
  },
} satisfies Template;

async function openBook() {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<Suspense fallback={<div>Loading...</div>}><BookPage params={Promise.resolve({ bookId: 'book-1' })} /></Suspense>);
  });
  await screen.findByTestId('segment-assistant-1');
  return view;
}

async function redo() {
  await userEvent.setup().click(screen.getByRole('button', { name: 'Redo' }));
  await screen.findByTestId('candidate');
  await waitFor(() => expect((screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(false));
}

describe('redo narration candidate lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readInput.mockReturnValue({ input1: 'New outline', narrationMode: 'outline' });
    mocks.fetcher.mockImplementation(async (path: string) => {
      if (path === '/api/books/book-1') return book;
      if (path === '/api/templates/template-1/merged') return template;
      return {};
    });
    mocks.streamAiRequest.mockImplementation(async (_request, handlers) => {
      handlers.onModel({ service: 'together', model: 'new-model' });
      handlers.onChunk('Replacement story');
      return 'Replacement story';
    });
  });
  afterEach(cleanup);

  it('keeps both original segments on rejection and never sends a mutation', async () => {
    await openBook();
    await redo();
    expect(screen.getByTestId('segment-user-1').textContent).toContain('OUTLINE: Continue');
    expect(screen.getByTestId('segment-assistant-1').textContent).toContain('Original story');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(screen.queryByTestId('candidate')).toBeNull());
    expect(screen.getByTestId('segment-assistant-1').textContent).toContain('Original story');
    expect(mocks.fetcher.mock.calls.filter(([path]) => path.includes('/segments'))).toHaveLength(0);
  });

  it('still removes a newly created user prompt when a fresh candidate is rejected', async () => {
    await openBook();
    await userEvent.setup().click(screen.getByRole('button', { name: 'SEND' }));
    await screen.findByTestId('candidate');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Reject' }) as HTMLButtonElement).disabled).toBe(false));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(screen.queryByTestId('candidate')).toBeNull());
    expect(mocks.fetcher.mock.calls.some(([path, options]) =>
      path === '/api/books/book-1/segments' && options.method === 'POST')).toBe(true);
    expect(mocks.fetcher.mock.calls.some(([path, options]) =>
      path.startsWith('/api/books/book-1/segments/') && options.method === 'DELETE')).toBe(true);
    expect(screen.getByTestId('segment-assistant-1').textContent).toContain('Original story');
  });

  it.each(['together', 'openAi', 'refuseless'])('saves the selected %s provider and model only on acceptance', async service => {
    mocks.streamAiRequest.mockImplementationOnce(async (_request, handlers) => {
      handlers.onModel({ service, model: 'new-model' });
      handlers.onChunk('Replacement story');
      return 'Replacement story';
    });
    await openBook();
    await redo();
    expect(mocks.fetcher.mock.calls.filter(([path]) => path.includes('/segments'))).toHaveLength(0);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Accept' }));

    await waitFor(() => expect(screen.queryByTestId('candidate')).toBeNull());
    const mutation = mocks.fetcher.mock.calls.find(([path]) => path.includes('/segments/'));
    expect(mutation?.[0]).toBe('/api/books/book-1/segments/assistant-1');
    expect(mutation?.[1].method).toBe('PATCH');
    expect(JSON.parse(mutation?.[1].body)).toMatchObject({
      id: 'assistant-1', content: 'Replacement story', toSummarize: true,
      narrationModel: { service, model: 'new-model' },
    });
    expect(screen.getByTestId('segment-assistant-1').textContent).toContain('Replacement story');
    expect(screen.getByTestId('segment-user-1')).toBeTruthy();
  });

  it('retains the original and candidate when saving fails', async () => {
    mocks.fetcher.mockImplementation(async (path: string) => {
      if (path === '/api/books/book-1') return book;
      if (path === '/api/templates/template-1/merged') return template;
      if (path.includes('/segments/')) throw new Error('Save failed');
      return {};
    });
    await openBook();
    await redo();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByTestId('candidate')).toBeTruthy();
    expect(screen.getByTestId('segment-assistant-1').textContent).toContain('Original story');
  });

  it('retains the original pair if generation fails', async () => {
    mocks.streamAiRequest.mockRejectedValue(new Error('Generation failed'));
    await openBook();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Redo' }));
    await waitFor(() => expect(mocks.showAlert).toHaveBeenCalledWith('Generation failed', expect.any(Object)));
    expect(screen.queryByTestId('candidate')).toBeNull();
    expect(screen.getByTestId('segment-user-1')).toBeTruthy();
    expect(screen.getByTestId('segment-assistant-1').textContent).toContain('Original story');
  });

  it('keeps the old assistant out of both redo and retry prompts and tracks models per version', async () => {
    mocks.streamAiRequest
      .mockImplementationOnce(async (_request, handlers) => {
        handlers.onModel({ service: 'together', model: 'first-model' });
        return 'First candidate';
      })
      .mockImplementationOnce(async (_request, handlers) => {
        handlers.onModel({ service: 'refuseless', model: 'second-model' });
        return 'Second candidate';
      });
    await openBook();
    await redo();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(screen.getByText('second-model')).toBeTruthy());
    expect(mocks.streamAiRequest).toHaveBeenCalledTimes(2);
    for (const [request] of mocks.streamAiRequest.mock.calls) {
      expect(request.messages[0].content).toContain('Earlier story');
      expect(request.messages[0].content).not.toContain('Original story');
    }
    await userEvent.setup().click(screen.getByRole('button', { name: 'Version 1' }));
    expect(screen.getByText('first-model')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Version 2' }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(screen.queryByTestId('candidate')).toBeNull());
    const mutation = mocks.fetcher.mock.calls.find(([path]) => path.includes('/segments/'));
    expect(JSON.parse(mutation?.[1].body)).toMatchObject({
      content: 'Second candidate',
      narrationModel: { service: 'refuseless', model: 'second-model' },
    });
  });
});

describe('writing mode candidate lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.fetcher.mockImplementation(async (path: string) => {
      if (path === '/api/books/book-1') return book;
      if (path === '/api/templates/template-1/merged') return template;
      return {};
    });
    mocks.streamAiRequest.mockResolvedValue('Creative story');
  });
  afterEach(cleanup);

  it.each(['startEnd', 'startOnly', 'events'])('saves %s on the source and makes one narration call with flexible input', async narrationMode => {
    mocks.readInput.mockReturnValue({ input1: 'John confronts Bob. They forgive.', narrationMode });
    await openBook();
    await userEvent.setup().click(screen.getByRole('button', { name: 'SEND' }));
    await screen.findByTestId('candidate');
    const write = mocks.fetcher.mock.calls.find(([path, options]) => path.endsWith('/segments') && options.method === 'POST');
    expect(JSON.parse(write![1].body).segment).toMatchObject({ role: 'user', narrationMode, content: 'John confronts Bob. They forgive.' });
    expect(screen.getByTestId('candidate-mode').textContent).toBe(narrationMode);
    expect(mocks.streamAiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.streamAiRequest.mock.calls[0][0]).toMatchObject({ feature: 'narration' });
    expect(mocks.streamAiRequest.mock.calls[0][0].systemMessage).not.toBe('System');
  });

  it('retries with the captured mode and latest source edit rather than the next-input mode', async () => {
    mocks.readInput.mockReturnValue({ input1: 'Confrontation and forgiveness', narrationMode: 'events' });
    const user = userEvent.setup();
    await openBook();
    await user.click(screen.getByRole('button', { name: 'SEND' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Try Again' }) as HTMLButtonElement).disabled).toBe(false));
    const editButtons = screen.getAllByRole('button', { name: 'Edit source' });
    await user.click(editButtons.at(-1)!);
    await screen.findByText('Edited direction');
    mocks.readInput.mockReturnValue({ input1: 'Next outline', narrationMode: 'outline' });
    await user.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(mocks.streamAiRequest).toHaveBeenCalledTimes(2));
    const retry = mocks.streamAiRequest.mock.calls[1][0];
    expect(retry.systemMessage).toBe(mocks.streamAiRequest.mock.calls[0][0].systemMessage);
    expect(retry.messages[0].content).toContain('Edited direction');
    expect(retry.messages[0].content).not.toContain('Next outline');
    expect(screen.getByTestId('candidate-mode').textContent).toBe('events');
  });

  it.each(['startEnd', 'startOnly', 'events'] as const)('redoes a reloaded %s source with its saved mode', async narrationMode => {
    const reloadedBook = { ...book, storySegments: book.storySegments.map(segment => segment.id === 'user-1'
      ? { ...segment, narrationMode, content: 'OUTLINE: Keep this literal direction.' } : segment) };
    mocks.fetcher.mockImplementation(async (path: string) => {
      if (path === '/api/books/book-1') return reloadedBook;
      if (path === '/api/templates/template-1/merged') return template;
      return {};
    });
    mocks.readInput.mockReturnValue({ input1: 'Next outline', narrationMode: 'outline' });
    await openBook();
    await redo();
    const request = mocks.streamAiRequest.mock.calls[0][0];
    expect(request.systemMessage).not.toBe('System');
    expect(request.messages[0].content).toContain('OUTLINE: Keep this literal direction.');
    expect(request.messages[0].content).not.toContain('Original story');
    expect(screen.getByTestId('candidate-mode').textContent).toBe(narrationMode);
    expect(mocks.fetcher.mock.calls.filter(([path]) => path.includes('/segments'))).toHaveLength(0);
  });

  it.each(['outline', 'startEnd', 'startOnly', 'events'])('rejects empty %s input before saving or generating', async narrationMode => {
    mocks.readInput.mockReturnValue({ input1: '  ', narrationMode });
    await openBook();
    await userEvent.setup().click(screen.getByRole('button', { name: 'SEND' }));
    expect(mocks.showAlert).toHaveBeenCalled();
    expect(mocks.showAlert.mock.calls[0][0]).not.toContain('Generate');
    expect(mocks.streamAiRequest).not.toHaveBeenCalled();
    expect(mocks.fetcher.mock.calls.filter(([path]) => path.includes('/segments'))).toHaveLength(0);
  });
});

describe('starter narration', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.history.replaceState(null, '', '/book/book-1?starterSegmentId=100');
    mocks.fetcher.mockImplementation(async (path: string) => {
      if (path === '/api/books/book-1') return { ...book, storySegments: [{ id: '100', role: 'user', day: 0, content: 'Meet Mara.' }] };
      if (path === '/api/templates/template-1/merged') return template;
      return {};
    });
  });
  afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });
  it('streams directly, blocks conflicting actions, and saves without a candidate', async () => {
    let finish!: (content: string) => void;
    mocks.streamAiRequest.mockImplementation(async (_request, handlers) => {
      handlers.onModel({ service: 'together', model: 'starter-model' });
      handlers.onChunk('Starter story');
      return new Promise<string>(resolve => { finish = resolve; });
    });
    await act(async () => {
      render(<Suspense fallback={null}><BookPage params={Promise.resolve({ bookId: 'book-1' })} /></Suspense>);
    });
    await screen.findByLabelText('Starter narration');
    expect(screen.queryByTestId('candidate')).toBeNull();
    expect((screen.getByRole('button', { name: 'SEND' }) as HTMLButtonElement).disabled).toBe(true);
    const event = new CustomEvent('aistory:before-signin', { cancelable: true, detail: { pending: [] } });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await act(async () => finish('Starter story'));
    await waitFor(() => expect(screen.queryByLabelText('Starter narration')).toBeNull());
    expect(screen.queryByTestId('candidate')).toBeNull();
    const writes = mocks.fetcher.mock.calls.filter(([path, options]) => path.endsWith('/segments') && options?.method === 'POST');
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0][1].body).segment).toMatchObject({ role: 'assistant', content: 'Starter story', narrationModel: { service: 'together', model: 'starter-model' } });
  });
});

describe('book chat', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.readInput.mockReturnValue({ input1: 'Keep going', narrationMode: 'outline' });
    mocks.fetcher.mockImplementation(async (path: string) => {
      if (path === '/api/books/book-1') return book;
      if (path === '/api/books/book-2') return { ...book, bookId: 'book-2', storySegments: [
        { id: 'other', role: 'assistant', day: 0, content: 'Another story' },
      ] };
      if (path === '/api/templates/template-1/merged') return template;
      return {};
    });
  });
  afterEach(cleanup);

  it('streams a reply once, keeps it when closed, and uses the latest story for follow-ups', async () => {
    const firstReply = Promise.withResolvers<string>();
    mocks.streamAiRequest.mockImplementationOnce((_request, handlers: AiStreamHandlers) => {
      handlers.onModel?.({ service: 'together', model: 'review-model' });
      handlers.onChunk('A strong opening');
      return firstReply.promise;
    }).mockResolvedValueOnce('A new scene').mockResolvedValueOnce('Build on the new scene.');

    const user = userEvent.setup();
    await openBook();
    await user.click(screen.getByRole('button', { name: 'Chat' }));
    const chat = within(screen.getByRole('dialog', { name: 'Book chat' }));
    const message = chat.getByRole<HTMLTextAreaElement>('textbox', { name: 'Chat message' });
    expect(chat.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
    await user.click(chat.getByRole('button', { name: 'Review the current story' }));
    expect(message.value).toBe('Review the current story');
    expect(mocks.streamAiRequest).not.toHaveBeenCalled();
    await user.keyboard('{Enter}{Enter}');
    await chat.findByText('A strong opening');
    expect(mocks.streamAiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.streamAiRequest.mock.calls[0][0].messages[0].content).toContain('Original story');
    expect(mocks.fetcher.mock.calls.every(([, options]) => !options?.method)).toBe(true);

    await user.click(chat.getByRole('button', { name: 'Close' }));
    expect(mocks.streamAiRequest.mock.calls[0][1].signal.aborted).toBe(false);
    await act(async () => firstReply.resolve('A strong opening with room to grow.'));

    await user.click(screen.getByRole('button', { name: 'SEND' }));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Accept' }).disabled).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    await screen.findByText('A new scene');

    await user.click(screen.getByRole('button', { name: 'Chat' }));
    const reopened = within(screen.getByRole('dialog', { name: 'Book chat' }));
    expect(reopened.getByText('A strong opening with room to grow.')).toBeTruthy();
    expect(reopened.getByText('Together AI · review-model')).toBeTruthy();
    await user.type(reopened.getByRole('textbox', { name: 'Chat message' }), 'What next?');
    await user.click(reopened.getByRole('button', { name: 'Send' }));
    await reopened.findByText('Build on the new scene.');
    expect(mocks.streamAiRequest.mock.calls[2][0].messages).toEqual([
      { role: 'user', content: 'Review the current story' },
      { role: 'assistant', content: 'A strong opening with room to grow.' },
      { role: 'user', content: expect.stringContaining('A new scene') },
    ]);
    expect(mocks.streamAiRequest.mock.calls[2][0].messages[2].content).toContain('What next?');
    expect(mocks.fetcher.mock.calls.filter(([, options]) => options?.method).map(([path]) => path))
      .toEqual(['/api/books/book-1/segments', '/api/books/book-1/segments']);

    await user.click(reopened.getByRole('button', { name: 'New chat' }));
    expect(reopened.queryByRole('log')).toBeNull();
    expect(reopened.getByRole('button', { name: 'Where do you think it should go next?' })).toBeTruthy();
  });

  it('restores the question and omits the failed exchange when retrying', async () => {
    mocks.streamAiRequest.mockImplementationOnce(async (_request, handlers: AiStreamHandlers) => {
      handlers.onChunk('Incomplete');
      throw new Error('Provider busy');
    }).mockResolvedValueOnce('Try a quieter scene.');

    const user = userEvent.setup();
    await openBook();
    await user.click(screen.getByRole('button', { name: 'Chat' }));
    const chat = within(screen.getByRole('dialog', { name: 'Book chat' }));
    const question = 'Where do you think it should go next?';
    await user.click(chat.getByRole('button', { name: question }));
    await user.click(chat.getByRole('button', { name: 'Send' }));
    expect((await chat.findByRole('alert')).textContent).toBe('Provider busy');
    expect(chat.queryByText('Incomplete')).toBeNull();
    expect(chat.getByRole<HTMLTextAreaElement>('textbox', { name: 'Chat message' }).value).toBe(question);

    await user.click(chat.getByRole('button', { name: 'Send' }));
    await chat.findByText('Try a quieter scene.');
    expect(mocks.streamAiRequest.mock.calls[1][0]).toEqual(mocks.streamAiRequest.mock.calls[0][0]);
    expect(chat.queryByRole('alert')).toBeNull();
  });

  it('aborts a pending reply and starts over when switching books', async () => {
    const reply = Promise.withResolvers<string>();
    mocks.streamAiRequest.mockReturnValueOnce(reply.promise).mockResolvedValueOnce('A review of the other story.');
    const user = userEvent.setup();
    const { rerender } = await openBook();
    await user.click(screen.getByRole('button', { name: 'Chat' }));
    const first = within(screen.getByRole('dialog', { name: 'Book chat' }));
    await user.click(first.getByRole('button', { name: 'Review the current story' }));
    await user.click(first.getByRole('button', { name: 'Send' }));

    const nextParams = Promise.resolve({ bookId: 'book-2' });
    await act(async () => rerender(<Suspense fallback={null}><BookPage params={nextParams} /></Suspense>));
    await screen.findByText('Another story');
    const firstStream: AiStreamHandlers = mocks.streamAiRequest.mock.calls[0][1];
    expect(firstStream.signal?.aborted).toBe(true);
    await act(async () => {
      firstStream.onChunk('Stale reply');
      reply.resolve('Stale reply');
    });

    await user.click(screen.getByRole('button', { name: 'Chat' }));
    const second = within(screen.getByRole('dialog', { name: 'Book chat' }));
    expect(second.queryByRole('log')).toBeNull();
    await user.click(second.getByRole('button', { name: 'Review the current story' }));
    await user.click(second.getByRole('button', { name: 'Send' }));
    await second.findByText('A review of the other story.');
    expect(mocks.streamAiRequest.mock.calls[1][0].messages).toEqual([
      { role: 'user', content: expect.stringContaining('Another story') },
    ]);
  });

  it('sends story context beyond 64 KiB and displays the reply', async () => {
    const longScene = '界'.repeat(22_000);
    mocks.fetcher.mockResolvedValueOnce({ ...book, storySegments: [...book.storySegments, {
      id: 'long-scene', role: 'assistant', day: 0, content: longScene,
    }] });
    mocks.streamAiRequest.mockResolvedValueOnce('A review of the long scene.');
    const user = userEvent.setup();
    await openBook();
    await user.click(screen.getByRole('button', { name: 'Chat' }));
    const chat = within(screen.getByRole('dialog', { name: 'Book chat' }));
    await user.click(chat.getByRole('button', { name: 'Review the current story' }));
    await user.click(chat.getByRole('button', { name: 'Send' }));
    await chat.findByText('A review of the long scene.');
    expect(mocks.streamAiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.streamAiRequest.mock.calls[0][0].messages[0].content).toContain(longScene);
  });
});

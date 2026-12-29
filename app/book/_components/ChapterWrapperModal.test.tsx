/** @vitest-environment jsdom */

import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { streamAiRequest } from '@/lib/aiStreamClient';
import type { StorySegment } from '@/types';
import ChapterWrapperModal from './ChapterWrapperModal';

vi.mock('@/lib/aiStreamClient', () => ({ streamAiRequest: vi.fn() }));
vi.mock('@/components/AlertBox', () => ({ useAlert: () => ({ showAlert: vi.fn() }) }));

afterEach(cleanup);

it('summarizes only the preview prose even when a saved summary crosses the chapter cutoff', async () => {
  vi.mocked(streamAiRequest).mockResolvedValue('Generated summary');
  const segments: StorySegment[] = [
    { id: '1', day: 0, role: 'assistant', content: 'First scene', excludeFromPrevStory: true },
    { id: '2', day: 0, role: 'user', content: 'Continue' },
    { id: '3', day: 0, role: 'assistant', content: 'Last selected scene', segmentSummaryId: 'shared' },
  ];
  render(<ChapterWrapperModal
    template={{
      templateId: 'template', name: 'Template', ownerEmail: 'owner@example.com',
      storyBackground: 'Background', writingStyle: '', imageUrl: null,
      promptBuilder: {
        narration1: null, narration2: null, narrationSystem: null,
        enhancer: null, enhancerSystem: null, segmentSummarizer: null, segmentSummarizerSystem: null,
        chapterSummarizer: '{background}|{previousChapters}|{currentChapter}', chapterSummarizerSystem: null,
      },
    }}
    book={{
      bookId: 'book', name: 'Book', templateId: 'template',
      chapters: [{ id: 'old', title: 'Earlier chapter', summary: 'Earlier story' }],
      storySegments: [
        ...segments,
        { id: '4', day: 0, role: 'assistant', content: 'Later scene', segmentSummaryId: 'shared' },
        { id: '5', day: 0, role: 'assistant', content: 'Ending' },
      ],
      segmentSummaries: [{ id: 'shared', content: 'Includes later scene' }],
      longTermMemory: createEmptyLongTermMemoryState(),
    }}
    segments={segments}
    onClose={vi.fn()}
    onSave={vi.fn()}
  />);

  const preview = await screen.findByDisplayValue('First scene Last selected scene') as HTMLTextAreaElement;
  await userEvent.setup().click(screen.getByRole('button', { name: 'Generate Summary' }));
  expect(vi.mocked(streamAiRequest).mock.calls[0][0].messages).toEqual([
    { role: 'user', content: 'Background||' + preview.value },
  ]);
});

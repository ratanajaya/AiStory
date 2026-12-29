// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { coverSource, presentStories } from '@/lib/anthology';
import PublicTemplateGrid from './PublicTemplateGrid';

const mocks = vi.hoisted(() => ({ fetcher: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/FetcherProvider', () => ({ useFetcher: () => ({ fetcher: mocks.fetcher }) }));

const original = 'https://storage.googleapis.com/example/template-images/LCGycGKKr.jpg';
const custom = 'https://storage.googleapis.com/example/template-images/upload.jpg';
const cards = [
  { name: 'A new story', templateId: 'other', imageUrl: custom, storyBackground: 'A new premise' },
  { name: 'The Lantern Road', templateId: 'eMS-zWb7N', imageUrl: original, storyBackground: 'World building' },
];

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('uses artwork only for original uploads and never invents unpublished stories', () => {
  const stories = presentStories(cards);
  expect(stories.map(item => item.templateId)).toEqual(['eMS-zWb7N', 'other']);
  expect(stories[0].cover).toBe('/covers/lantern.webp');
  expect(stories[0].sample).not.toContain('World building');
  expect(coverSource(original)).toBe(stories[0].cover);
  expect(presentStories([{ ...cards[1], imageUrl: custom }])[0].cover).toBe(custom);
  expect(presentStories([{ ...cards[1], imageUrl: null }])[0].cover).toBeNull();
  expect(presentStories([cards[0]])).toEqual([expect.objectContaining({ cover: custom, sample: 'A new premise' })]);
});

it('browses without requests, starts only the selected story once and keeps the starter handoff on retry', async ({ onTestFinished }) => {
  // jsdom has no native top layer.
  const prototype = HTMLDialogElement.prototype;
  if (!prototype.showModal) {
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
    onTestFinished(() => {
      Reflect.deleteProperty(prototype, 'showModal');
      Reflect.deleteProperty(prototype, 'close');
    });
  }
  const user = userEvent.setup();
  render(<PublicTemplateGrid initial={presentStories(cards)} />);
  await user.click(screen.getByRole('button', { name: 'Preview The Lantern Road' }));
  await user.click(screen.getByLabelText('Previous story'));
  expect(screen.getByText('A new premise', { selector: '.passage' })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' });
  expect(screen.getByRole('heading', { name: 'The Lantern Road' })).toBeTruthy();
  await user.click(screen.getByLabelText('Close preview'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Preview A new story' }));
  expect(mocks.fetcher).not.toHaveBeenCalled();

  let reject!: (error: Error) => void;
  mocks.fetcher.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await user.dblClick(screen.getByRole('button', { name: 'Start Book' }));
  expect(mocks.fetcher).toHaveBeenCalledTimes(1);
  expect(mocks.fetcher).toHaveBeenCalledWith('/api/public/templates/other/start', expect.objectContaining({ method: 'POST' }));
  await act(async () => reject(new Error('Could not start')));
  expect(screen.getByRole('alert').textContent).toBe('Could not start');
  mocks.fetcher.mockResolvedValue({ bookId: 'b1', starterSegmentId: 's1' });
  await user.click(screen.getByRole('button', { name: 'Start Book' }));
  expect(mocks.push).toHaveBeenCalledWith('/book/b1?starterSegmentId=s1');
});

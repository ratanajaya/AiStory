/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ fetcher: vi.fn(), push: vi.fn(), alert: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/FetcherProvider', () => ({ useFetcher: () => ({ fetcher: mocks.fetcher }) }));
vi.mock('@/components/AlertBox', () => ({ useAlert: () => ({ showAlert: mocks.alert }) }));
vi.mock('@/components/PromptEditorSection', () => ({ PromptEditorSection: () => null }));
import TemplateForm from './TemplateForm';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.fetcher.mockImplementation(async (path: string) => {
    if (path === '/api/viewer') return { isAdmin: false };
    return { templateId: 't1', name: 'Template', storyBackground: 'Background', writingStyle: 'Style', starterOutline: 'Meet Mara.\nA storm arrives.', promptBuilder: {} };
  });
});
afterEach(cleanup);
it('loads, edits, and persists a multiline starter outline', async () => {
  render(<TemplateForm templateId="t1" />);
  const field = await screen.findByRole('textbox', { name: 'Starter Outline' });
  expect((field as HTMLTextAreaElement).value).toBe('Meet Mara.\nA storm arrives.');
  await userEvent.setup().clear(field);
  await userEvent.setup().type(field, 'A new opening.\nMara departs.');
  await userEvent.setup().click(screen.getByRole('button', { name: 'Update Template' }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/templates'));
  const save = mocks.fetcher.mock.calls.find(([, options]) => options?.method === 'PUT');
  expect(JSON.parse(save![1].body).starterOutline).toBe('A new opening.\nMara departs.');
});
it('includes an edited starter outline in the pre-sign-in draft save', async () => {
  render(<TemplateForm templateId="t1" />);
  const field = await screen.findByRole('textbox', { name: 'Starter Outline' });
  expect((field as HTMLTextAreaElement).value).toBe('Meet Mara.\nA storm arrives.');
  await userEvent.setup().clear(field);
  await userEvent.setup().type(field, 'Saved before sign-in.');
  const detail = { pending: [] as Promise<unknown>[], returnTo: '' };
  await act(async () => {
    window.dispatchEvent(new CustomEvent('aistory:before-signin', { cancelable: true, detail }));
    await Promise.all(detail.pending);
  });
  const save = mocks.fetcher.mock.calls.find(([, options]) => options?.method === 'PUT');
  expect(JSON.parse(save![1].body).starterOutline).toBe('Saved before sign-in.');
});

const memoryContent = { schemaVersion: 1, entries: {
  mara: { category: 'character', title: 'Mara', attributes: { role: 'Captain' } },
} };

it('loads, edits, and clears template memory using the book content editor format', async () => {
  mocks.fetcher.mockImplementation(async (path: string) => path === '/api/viewer' ? { isAdmin: false } : {
    templateId: 't1', name: 'Template', storyBackground: 'Background', writingStyle: 'Style', promptBuilder: {},
    longTermMemory: { ...createEmptyLongTermMemoryState(), content: memoryContent },
  });
  render(<TemplateForm templateId="t1" />);
  const field = await screen.findByRole('textbox', { name: 'Long-term memory:' });
  expect(JSON.parse((field as HTMLTextAreaElement).value)).toEqual(memoryContent);
  const changed = { ...memoryContent, entries: { mara: { ...memoryContent.entries.mara, title: 'Captain Mara' } } };
  fireEvent.change(field, { target: { value: JSON.stringify(changed) } });
  await userEvent.setup().click(screen.getByRole('button', { name: 'Update Template' }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalled());
  const save = mocks.fetcher.mock.calls.find(([, options]) => options?.method === 'PUT');
  expect(JSON.parse(save![1].body).longTermMemory).toEqual({ ...createEmptyLongTermMemoryState(), content: changed });
  fireEvent.change(field, { target: { value: ' \n ' } });
  await userEvent.setup().click(screen.getByRole('button', { name: 'Update Template' }));
  const clear = mocks.fetcher.mock.calls.filter(([, options]) => options?.method === 'PUT').at(-1);
  expect(JSON.parse(clear![1].body).longTermMemory).toBeNull();
});

it('saves edited memory before guest sign-in', async () => {
  render(<TemplateForm templateId="t1" />);
  const field = await screen.findByRole('textbox', { name: 'Long-term memory:' });
  expect((field as HTMLTextAreaElement).value).toBe('');
  fireEvent.change(field, { target: { value: JSON.stringify(memoryContent) } });
  const detail = { pending: [] as Promise<unknown>[], returnTo: '' };
  await act(async () => {
    window.dispatchEvent(new CustomEvent('aistory:before-signin', { cancelable: true, detail }));
    await Promise.all(detail.pending);
  });
  const save = mocks.fetcher.mock.calls.find(([, options]) => options?.method === 'PUT');
  expect(JSON.parse(save![1].body).longTermMemory).toEqual({ ...createEmptyLongTermMemoryState(), content: memoryContent });
  expect(detail.returnTo).toBe('/templates');
});

it.each(['{', '{"schemaVersion":2,"entries":{}}'])('blocks saving and sign-in for invalid memory %s', async value => {
  render(<TemplateForm templateId="t1" />);
  const field = await screen.findByRole('textbox', { name: 'Long-term memory:' });
  fireEvent.change(field, { target: { value } });
  expect(screen.getByRole('alert').textContent).toBeTruthy();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Update Template' }));
  const detail = { pending: [] as Promise<unknown>[], returnTo: '' };
  const event = new CustomEvent('aistory:before-signin', { cancelable: true, detail });
  await act(async () => { window.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
  expect(detail.pending).toEqual([]);
  expect(mocks.fetcher.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
  expect(mocks.push).not.toHaveBeenCalled();
});

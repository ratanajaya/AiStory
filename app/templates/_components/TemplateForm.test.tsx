/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ fetcher: vi.fn(), push: vi.fn(), alert: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/FetcherProvider', () => ({ useFetcher: () => ({ fetcher: mocks.fetcher }) }));
vi.mock('@/components/AlertBox', () => ({ useAlert: () => ({ showAlert: mocks.alert }) }));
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

it('creates a new template with its collapsed prompt overrides in a single request', async () => {
  const user = userEvent.setup();
  mocks.fetcher.mockResolvedValueOnce({ isAdmin: true });
  render(<TemplateForm />);
  await user.click(await screen.findByRole('checkbox', { name: /visible to everyone/ }));
  fireEvent.change(screen.getByLabelText('Name:'), { target: { value: 'Sea voyage' } });
  fireEvent.change(screen.getByLabelText('Story Background:'), { target: { value: 'At sea' } });
  fireEvent.change(screen.getByLabelText('Writing Style:'), { target: { value: 'Concise' } });
  const summary = screen.getByText('Prompt Builder');
  await user.click(summary);
  fireEvent.change(screen.getByLabelText('Narration request:'), { target: { value: '{TextboxInput}' } });
  await user.click(summary);
  await user.click(screen.getByRole('button', { name: 'Create Template' }));
  const writes = mocks.fetcher.mock.calls.filter(([, options]) => options?.method);
  expect(writes).toHaveLength(1);
  expect(writes[0][1].method).toBe('POST');
  expect(JSON.parse(writes[0][1].body)).toMatchObject({
    name: 'Sea voyage', isPublic: true, promptBuilder: { narration2: '{TextboxInput}' },
  });
});

it('saves prompts independently while required template fields and memory are invalid', async () => {
  const user = userEvent.setup();
  render(<TemplateForm templateId="t1" />);
  const summary = await screen.findByText('Prompt Builder');
  expect(screen.queryByText('Generate from Idea')).toBeNull();
  expect(summary.closest('details')?.open).toBe(false);
  await user.clear(screen.getByLabelText('Story Background:'));
  const memory = screen.getByLabelText('Long-term memory:');
  fireEvent.change(memory, { target: { value: '{' } });
  await user.click(summary);
  fireEvent.change(screen.getByLabelText('Narration request:'), { target: { value: 'Tell {TextboxInput}' } });
  await user.click(screen.getByRole('button', { name: 'Update Prompt Builder' }));
  const updates = () => mocks.fetcher.mock.calls.filter(([, options]) => options?.method === 'PUT')
    .map(([, options]) => JSON.parse(options.body));
  expect(updates()).toEqual([{ promptBuilder: expect.objectContaining({ narration2: 'Tell {TextboxInput}' }) }]);
  expect(mocks.push).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toContain('Template details still have unsaved changes');
  expect((memory as HTMLTextAreaElement).value).toBe('{');

  fireEvent.change(screen.getByLabelText('Story Background:'), { target: { value: 'A new setting' } });
  await user.clear(memory);
  await user.click(screen.getByRole('button', { name: 'Update Template' }));
  expect(updates()[1]).toHaveProperty('storyBackground', 'A new setting');
  expect(updates()[1]).not.toHaveProperty('promptBuilder');
  expect(mocks.push).toHaveBeenCalledWith('/templates');
});

it('keeps collapsed prompt edits pending for sign-in after saving template details', async () => {
  const user = userEvent.setup();
  render(<TemplateForm templateId="t1" />);
  const summary = await screen.findByText('Prompt Builder');
  await user.click(summary);
  fireEvent.change(screen.getByLabelText('Narration system prompt:'), { target: { value: 'Use past tense' } });
  await user.click(summary);
  fireEvent.change(screen.getByLabelText('Writing Style:'), { target: { value: 'Concise' } });
  await user.click(screen.getByRole('button', { name: 'Update Template' }));
  expect(mocks.push).not.toHaveBeenCalled();

  const detail = { pending: [] as Promise<unknown>[], returnTo: '' };
  await act(async () => {
    window.dispatchEvent(new CustomEvent('aistory:before-signin', { cancelable: true, detail }));
    await Promise.all(detail.pending);
  });
  const updates = mocks.fetcher.mock.calls.filter(([, options]) => options?.method === 'PUT')
    .map(([, options]) => JSON.parse(options.body));
  expect(updates[0]).toHaveProperty('writingStyle', 'Concise');
  expect(updates[0]).not.toHaveProperty('promptBuilder');
  expect(updates[1]).toEqual({ promptBuilder: expect.objectContaining({ narrationSystem: 'Use past tense' }) });
});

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

const generated = { name: 'Harbor Lights', storyBackground: 'Mara is a captain.', writingStyle: 'Present tense.' };

it('starts a guest session on demand and saves only the applied fields before sign-in', async () => {
  const user = userEvent.setup();
  mocks.fetcher.mockImplementation(async path => {
    if (path === '/api/viewer') return { kind: 'visitor', isAdmin: false };
    if (path === '/api/ai/template') return { ...generated, longTermMemory: memoryContent, starterOutline: 'Mara sets sail.' };
    return { templateId: 't1' };
  });
  render(<TemplateForm />);
  fireEvent.change(screen.getByLabelText('Name:'), { target: { value: 'My title' } });
  fireEvent.change(screen.getByLabelText('Story idea'), { target: { value: 'A captain' } });
  await user.click(screen.getByLabelText('Generate Long-term Memory'));
  await user.click(screen.getByLabelText('Generate Starter Outline'));
  await user.click(screen.getByRole('button', { name: 'Generate Template' }));
  const preview = within(await screen.findByRole('dialog', { name: 'Preview Template' }));
  expect(mocks.fetcher.mock.calls.map(([path]) => path)).toEqual(['/api/viewer', '/api/guest/session', '/api/ai/template']);
  expect(preview.getByText('Replaces existing content')).toBeTruthy();
  expect(preview.getByText('Mara')).toBeTruthy();
  expect(screen.getByLabelText<HTMLTextAreaElement>('Story Background:').value).toBe('');
  await user.click(preview.getByRole('checkbox', { name: 'Name' }));
  await user.click(preview.getByRole('button', { name: 'Apply Selected' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mocks.fetcher).not.toHaveBeenCalledWith('/api/templates', expect.anything());
  const detail = { pending: [] as Promise<unknown>[], returnTo: '' };
  await act(async () => {
    window.dispatchEvent(new CustomEvent('aistory:before-signin', { cancelable: true, detail }));
    await Promise.all(detail.pending);
  });
  const save = mocks.fetcher.mock.calls.find(([path]) => path === '/api/templates');
  expect(JSON.parse(save![1].body)).toMatchObject({
    ...generated, name: 'My title', longTermMemory: { ...createEmptyLongTermMemoryState(), content: memoryContent },
    starterOutline: 'Mara sets sail.',
  });
});

it('regenerates from the idea alone, preserves the last preview on failure, and never autosaves', async () => {
  const user = userEvent.setup();
  mocks.fetcher.mockResolvedValueOnce({ kind: 'user', isAdmin: true })
    .mockResolvedValueOnce(generated)
    .mockRejectedValueOnce(new Error('Provider unavailable'))
    .mockResolvedValueOnce({ ...generated, name: 'Another title' })
    .mockResolvedValueOnce({ templateId: 't2' });
  render(<TemplateForm />);
  const idea = 'A shipwreck near a lighthouse, in first person.';
  fireEvent.change(screen.getByLabelText('Story idea'), { target: { value: idea } });
  fireEvent.change(screen.getByLabelText('Writing Style:'), { target: { value: 'Past tense.' } });
  fireEvent.change(screen.getByLabelText('Starter Outline'), { target: { value: 'Leave port.' } });
  await user.click(await screen.findByRole('checkbox', { name: /visible to everyone/ }));
  await user.click(screen.getByText('Prompt Builder'));
  fireEvent.change(screen.getByLabelText('Narration request:'), { target: { value: 'Keep {TextboxInput}' } });
  await user.click(screen.getByRole('button', { name: 'Generate Template' }));
  await user.click(await screen.findByRole('button', { name: 'Regenerate' }));
  expect(await screen.findByText('Provider unavailable')).toBeTruthy();
  expect(screen.getByText(generated.name)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Regenerate' }));
  expect(await screen.findByText('Another title')).toBeTruthy();
  expect(mocks.fetcher.mock.calls.slice(1).map(([path, options]) => [path, JSON.parse(options.body)]))
    .toEqual(Array(3).fill(['/api/ai/template', { idea, includeMemory: false, includeStarterOutline: false }]));
  await user.click(screen.getByRole('button', { name: 'Apply Selected' }));
  expect(screen.getByLabelText<HTMLTextAreaElement>('Story idea').value).toBe(idea);
  await user.click(screen.getByRole('button', { name: 'Create Template' }));
  expect(JSON.parse(mocks.fetcher.mock.calls.at(-1)![1].body)).toMatchObject({
    ...generated, name: 'Another title', starterOutline: 'Leave port.', isPublic: true,
    promptBuilder: { narration2: 'Keep {TextboxInput}' },
  });
});

it('ignores a canceled request even when it finishes after a new preview', async () => {
  const user = userEvent.setup();
  let finish!: (value: typeof generated) => void;
  mocks.fetcher.mockResolvedValueOnce({ kind: 'guest', isAdmin: false })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ...generated, name: 'Second draft' });
  render(<TemplateForm />);
  fireEvent.change(screen.getByLabelText('Story idea'), { target: { value: 'Sailors' } });
  const start = screen.getByRole('button', { name: 'Generate Template' });
  await user.click(start);
  await user.keyboard('{Escape}');
  expect(mocks.fetcher.mock.calls[1][1].signal.aborted).toBe(true);
  await user.click(start);
  await act(async () => finish(generated));
  expect(screen.getByText('Second draft')).toBeTruthy();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByLabelText<HTMLInputElement>('Name:').value).toBe('');
});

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

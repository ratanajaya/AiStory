/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import type { Book } from '@/types';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { narrationModeIds, narrationModes } from '@/lib/narrationModes';
import { setupEditorGeometry } from '@/lib/editor/testDom';

const mocks = vi.hoisted(() => ({ fetcher: vi.fn(), input: vi.fn(), showAlert: vi.fn() }));
vi.mock('@/components/FetcherProvider', () => ({ useFetcher: () => ({ fetcher: mocks.fetcher }) }));
vi.mock('@/components/AlertBox', () => ({ useAlert: () => ({ showAlert: mocks.showAlert }) }));
vi.mock('react-resizable-panels', () => ({ Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
import useInputPanel from './useInputPanel';

setupEditorGeometry();
const book: Book = { bookId: 'b1', templateId: 't1', name: 'Book', draftOutline: 'Existing direction',
  storySegments: [], segmentSummaries: [], chapters: [], longTermMemory: createEmptyLongTermMemoryState() };
const draftCalls = () => mocks.fetcher.mock.calls.filter(([url]) => url.endsWith('/draft'));
const autocompleteCalls = () => mocks.fetcher.mock.calls.filter(([url]) => url === '/api/ai/autocomplete');
const available = { isAdmin: false, autocomplete: { available: true, model: { service: 'openAi', model: 'test-chat' } } };

function Harness({ currentBook = book, modeDisabled = false, disabled = false, ready = true }: {
  currentBook?: Book; modeDisabled?: boolean; disabled?: boolean; ready?: boolean;
}) {
  const panel = useInputPanel({ ready, book: currentBook, inputTag: 'OUTLINE:', modeDisabled, disabled });
  return <>{panel.element}<button onClick={() => mocks.input(panel.getUserInput())}>Read input</button>
    <button onClick={() => void panel.flushDraft()}>Save draft</button></>;
}
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); mocks.fetcher.mockResolvedValue({}); });
afterEach(async () => { cleanup(); await act(async () => {}); vi.restoreAllMocks(); vi.useRealTimers(); });
const editor = () => EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Segment direction' }))!;
function edit(value: string, head = value.length) {
  const view = editor();
  act(() => {
    view.focus();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: head }, userEvent: 'input.type' });
  });
}
async function advance(ms = 500) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
async function openAutocomplete(complete: () => unknown = () => ({ suffix: ' and heads for the station.' })) {
  mocks.fetcher.mockImplementation(async url => {
    if (url === '/api/viewer') return available;
    if (url === '/api/ai/autocomplete') return complete();
    return {};
  });
  const rendered = render(<Harness />);
  await act(async () => {});
  act(() => editor().focus());
  return rendered;
}

it('shows four compact writing modes and restores the draft without generating', () => {
  render(<Harness />);
  expect(within(screen.getByRole('group', { name: 'Writing mode' })).getAllByRole('button')).toHaveLength(4);
  expect(screen.getByRole('button', { name: 'Full outline' }).getAttribute('aria-pressed')).toBe('true');
  expect(editor().state.doc.toString()).toBe('Existing direction');
  expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull();
  expect(autocompleteCalls()).toHaveLength(0);
});

it('switches every mode without clearing text, updates placeholders, and saves direction only', async () => {
  render(<Harness />);
  edit('Confrontation, argument, forgiveness');
  for (const mode of narrationModeIds) {
    fireEvent.click(screen.getByRole('button', { name: narrationModes[mode].label }));
    expect(editor().state.doc.toString()).toBe('Confrontation, argument, forgiveness');
    expect(editor().contentDOM.getAttribute('aria-placeholder')).toContain(narrationModes[mode].placeholder);
    fireEvent.click(screen.getByRole('button', { name: 'Read input' }));
    expect(mocks.input).toHaveBeenLastCalledWith({ input1: 'Confrontation, argument, forgiveness', narrationMode: mode });
  }
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save draft' })); });
  expect(draftCalls()).toHaveLength(1);
  expect(JSON.parse(draftCalls()[0][1].body)).toEqual({ draftOutline: 'Confrontation, argument, forgiveness' });
  expect(autocompleteCalls()).toHaveLength(0);
});

it('keeps a pending save attached to its original book when switching books', async () => {
  const rendered = render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Start only' }));
  edit('Original book edit');
  rendered.rerender(<Harness currentBook={{ ...book, bookId: 'b2', draftOutline: 'Other draft' }} />);
  await act(async () => {});
  expect(editor().state.doc.toString()).toBe('Other draft');
  expect(screen.getByRole('button', { name: 'Full outline' }).getAttribute('aria-pressed')).toBe('true');
  expect(draftCalls()[0][0]).toBe('/api/books/b1/draft');
  expect(JSON.parse(draftCalls()[0][1].body)).toEqual({ draftOutline: 'Original book edit' });
  edit('Other book edit');
  await advance();
  expect(draftCalls()[1][0]).toBe('/api/books/b2/draft');
  expect(JSON.parse(draftCalls()[1][1].body)).toEqual({ draftOutline: 'Other book edit' });
});

it('restores only once when ready and leaves local edits intact across server updates', () => {
  const rendered = render(<Harness ready={false} />);
  expect(editor().state.doc.toString()).toBe('');
  rendered.rerender(<Harness />);
  expect(editor().state.doc.toString()).toBe('Existing direction');
  edit('Local draft');
  rendered.rerender(<Harness currentBook={{ ...book, draftOutline: 'Older server draft' }} />);
  expect(editor().state.doc.toString()).toBe('Local draft');
});

it.each([{ modeDisabled: true }, { disabled: true }, { ready: false }])('preserves editing and mode locks for %j', props => {
  render(<Harness {...props} />);
  for (const button of within(screen.getByRole('group')).getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(editor().contentDOM.getAttribute('contenteditable')).toBe(props.disabled ? 'false' : 'true');
});

it('debounces saves and flushes the current text immediately for sign-in handoff', async () => {
  render(<Harness />);
  edit('First draft');
  await advance(499);
  expect(draftCalls()).toHaveLength(0);
  await advance(1);
  expect(draftCalls()).toHaveLength(1);
  edit('Before sign-in');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save draft' })); });
  expect(JSON.parse(draftCalls()[1][1].body)).toEqual({ draftOutline: 'Before sign-in' });
  await advance();
  expect(draftCalls()).toHaveLength(2);
});

it('shows real inline ghost text, accepts with Tab, and saves only accepted content', async () => {
  await openAutocomplete();
  const draft = 'Mara packs a bag for her trip';
  edit(draft);
  await advance(499);
  expect(autocompleteCalls()).toHaveLength(0);
  await advance(1);
  expect(JSON.parse(autocompleteCalls()[0][1].body)).toEqual({ bookId: 'b1', before: draft, after: '' });
  expect(editor().dom.querySelector('.cm-ghost')?.textContent).toBe(' and heads for the station.');
  expect(editor().state.doc.toString()).toBe(draft);
  expect(JSON.parse(draftCalls()[0][1].body)).toEqual({ draftOutline: draft });
  fireEvent.keyDown(editor().contentDOM, { key: 'Tab', code: 'Tab', keyCode: 9 });
  expect(editor().state.doc.toString()).toBe(draft + ' and heads for the station.');
  await advance();
  expect(JSON.parse(draftCalls()[1][1].body)).toEqual({ draftOutline: draft + ' and heads for the station.' });
  expect(autocompleteCalls()).toHaveLength(1);
  act(() => { undo(editor()); });
  expect(editor().state.doc.toString()).toBe(draft);
});

it('supports manual requests, partial acceptance, Escape, and ghost clicks', async () => {
  await openAutocomplete();
  edit('Mara');
  await advance();
  expect(autocompleteCalls()).toHaveLength(0);
  fireEvent.keyDown(editor().contentDOM, { key: '\\', code: 'Backslash', altKey: true, keyCode: 220 });
  await advance(0);
  fireEvent.click(screen.getByRole('button', { name: 'Word' }));
  expect(editor().state.doc.toString()).toBe('Mara and');
  fireEvent.keyDown(editor().contentDOM, { key: 'Escape', code: 'Escape', keyCode: 27 });
  expect(editor().dom.querySelector('.cm-ghost')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Suggest' }));
  await advance(0);
  fireEvent.click(editor().dom.querySelector('.cm-ghost')!);
  expect(editor().state.doc.toString()).toBe('Mara and and heads for the station.');
});

it.each(['mode', 'settings', 'actor', 'sign-in', 'disabled', 'unmount'])('cancels pending completion on %s', async reason => {
  let finish!: (value: { suffix: string }) => void;
  const rendered = await openAutocomplete(() => new Promise(resolve => { finish = resolve; }));
  edit('Mara packs a bag for her trip');
  await advance();
  const signal = autocompleteCalls()[0][1].signal as AbortSignal;
  if (reason === 'mode') fireEvent.click(screen.getByRole('button', { name: 'Events' }));
  if (reason === 'settings') act(() => { window.dispatchEvent(new Event('aistory:settings')); });
  if (reason === 'actor') act(() => { window.dispatchEvent(new Event('aistory:actor')); });
  if (reason === 'sign-in') act(() => { window.dispatchEvent(new Event('aistory:before-signin')); });
  if (reason === 'disabled') rendered.rerender(<Harness disabled />);
  if (reason === 'unmount') rendered.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => { finish({ suffix: ' stale suggestion' }); });
  expect(document.querySelector('.cm-ghost')).toBeNull();
  expect(mocks.showAlert).not.toHaveBeenCalled();
});

it('reports failures at most once a minute and lets the writer request again', async () => {
  await openAutocomplete(() => { throw new Error('Generation failed. Check your provider.'); });
  edit('Mara packs a bag for her trip');
  await advance();
  expect(mocks.showAlert).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Suggest' }));
  await advance(0);
  expect(mocks.showAlert).toHaveBeenCalledTimes(1);
  await advance(60_000);
  fireEvent.click(screen.getByRole('button', { name: 'Suggest' }));
  await advance(0);
  expect(mocks.showAlert).toHaveBeenCalledTimes(2);
});

it('preserves missing-key guidance and never requests a completion without availability', async () => {
  mocks.fetcher.mockResolvedValue({ ...available, autocomplete: { ...available.autocomplete, available: false } });
  render(<Harness />);
  await act(async () => {});
  edit('Mara packs a bag for her trip');
  await advance();
  expect(autocompleteCalls()).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Add your API key' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Suggest' })).toBeNull();
});

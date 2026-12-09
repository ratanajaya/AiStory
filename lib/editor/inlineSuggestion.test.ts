/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { history, undo } from '@codemirror/commands';
import { acceptSuggestion, dismissSuggestion, inlineSuggestion, suggestionState, triggerSuggestion } from '@/lib/editor/inlineSuggestion';
import { setupEditorGeometry } from '@/lib/editor/testDom';

setupEditorGeometry();
let view: EditorView;
const fetchCompletion = vi.fn();
beforeEach(() => { vi.useFakeTimers(); fetchCompletion.mockReset().mockResolvedValue(' and heads home.'); });
afterEach(() => { view?.destroy(); document.body.replaceChildren(); vi.useRealTimers(); });
function open(doc = '', head = doc.length) {
  const parent = document.body.appendChild(document.createElement('div'));
  view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: head }, extensions: [markdown(), history(), inlineSuggestion(fetchCompletion)] }) });
  view.focus();
  return view;
}
function type(text: string) {
  const head = view.state.selection.main.head;
  view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + text.length }, userEvent: 'input.type' });
}

it('debounces eligible edits, includes following context, and inserts at the cursor', async () => {
  const doc = 'Mara reaches the station\nLater she returns.';
  open(doc, doc.indexOf('\n'));
  type(' alone');
  await vi.advanceTimersByTimeAsync(499);
  expect(fetchCompletion).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchCompletion).toHaveBeenCalledWith('Mara reaches the station alone', '\nLater she returns.', expect.any(AbortSignal));
  expect(view.dom.querySelector('.cm-ghost')?.textContent).toBe(' and heads home.');
  expect(view.state.doc.toString()).not.toContain('heads home');
  expect(acceptSuggestion(view, 'all')).toBe(true);
  expect(view.state.doc.toString()).toBe('Mara reaches the station alone and heads home.\nLater she returns.');
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe('Mara reaches the station alone\nLater she returns.');
  await vi.advanceTimersByTimeAsync(1000);
  expect(fetchCompletion).toHaveBeenCalledTimes(1);
});

it('supports manual completion of short text, type-through, and word acceptance', async () => {
  open('Mara');
  triggerSuggestion(view);
  await vi.advanceTimersByTimeAsync(0);
  type(' and');
  expect(suggestionState(view.state).suggestion?.text).toBe(' heads home.');
  expect(acceptSuggestion(view, 'word')).toBe(true);
  expect(view.state.doc.toString()).toBe('Mara and heads');
  expect(suggestionState(view.state).suggestion?.text).toBe(' home.');
  type(' elsewhere');
  expect(suggestionState(view.state).suggestion).toBeNull();
});

it('limits context and permits manual requests within a line', async () => {
  open('a'.repeat(3000) + 'following'.repeat(100), 3000);
  triggerSuggestion(view);
  expect(fetchCompletion.mock.calls[0][0]).toHaveLength(2000);
  expect(fetchCompletion.mock.calls[0][1]).toHaveLength(400);
  await vi.advanceTimersByTimeAsync(0);
});

it.each(['short', '```\nconst a = thisIsLongEnough', '`thisIsLongEnoughForCompletion`', 'A long enough direction more text'])('does not automatically suggest in ineligible context: %s', async doc => {
  open(doc, doc.endsWith('more text') ? doc.indexOf('more text') : doc.startsWith('`') && !doc.startsWith('```') ? doc.length - 1 : doc.length);
  type('x');
  await vi.advanceTimersByTimeAsync(600);
  expect(fetchCompletion).not.toHaveBeenCalled();
});

it.each(['move', 'blur', 'escape', 'composition', 'destroy'])('aborts pending requests on %s and ignores late responses', async action => {
  let resolve!: (value: string) => void;
  fetchCompletion.mockImplementation(() => new Promise<string>(finish => { resolve = finish; }));
  open('Mara reaches the station');
  triggerSuggestion(view);
  const signal = fetchCompletion.mock.calls[0][2] as AbortSignal;
  if (action === 'move') view.dispatch({ selection: { anchor: 1 } });
  if (action === 'blur') view.contentDOM.blur();
  if (action === 'escape') expect(dismissSuggestion(view)).toBe(true);
  if (action === 'composition') view.contentDOM.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  if (action === 'destroy') view.destroy();
  expect(signal.aborted).toBe(true);
  resolve(' stale');
  await vi.advanceTimersByTimeAsync(0);
  expect(suggestionState(view.state).suggestion).toBeNull();
  if (action !== 'destroy') expect(suggestionState(view.state).loading).toBe(false);
});

it('waits for composition to finish before suggesting', async () => {
  open('Mara reaches the station');
  view.contentDOM.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  type(' alone');
  await vi.advanceTimersByTimeAsync(600);
  expect(fetchCompletion).not.toHaveBeenCalled();
  view.contentDOM.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchCompletion).toHaveBeenCalledTimes(1);
});

it('recovers after blurring during composition without a compositionend event', async () => {
  open('Mara reaches the station');
  view.contentDOM.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  view.contentDOM.blur();
  view.focus();
  type(' alone');
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchCompletion).toHaveBeenCalledTimes(1);
});

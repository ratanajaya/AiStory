'use client';

import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  acceptSuggestion, dismissSuggestion, inlineSuggestion, suggestionState, triggerSuggestion,
  type FetchCompletion,
} from '@/lib/editor/inlineSuggestion';

export type SegmentDirectionEditorHandle = { getContent(): string };

type Props = {
  children: ReactNode;
  ref?: Ref<SegmentDirectionEditorHandle>;
  initialValue: string;
  ready: boolean;
  disabled: boolean;
  autocompleteEnabled: boolean;
  scope: string;
  placeholder: string;
  onChange(value: string): void;
  fetchCompletion: FetchCompletion;
};

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--background)', color: 'var(--foreground)', borderRadius: '0.375rem' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'inherit', lineHeight: '1.5' },
  '.cm-content': { padding: '8px 0', minHeight: '100%', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0 12px' },
  '.cm-placeholder': { color: 'var(--muted-foreground)', whiteSpace: 'pre-wrap' },
  '.cm-ghost': { color: 'var(--muted-foreground)', cursor: 'pointer', whiteSpace: 'pre-wrap' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent)' },
});

/** A small plain-text editor; Markdown parsing is used only to avoid completing inside code. */
export function SegmentDirectionEditor({ ref, ...props }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const callbacks = useRef(props);
  const compartments = useRef({ autocomplete: new Compartment(), editable: new Compartment(), placeholder: new Compartment() });
  const restored = useRef(false);
  const [status, setStatus] = useState<ReturnType<typeof suggestionState>>({ suggestion: null, loading: false });

  useImperativeHandle(ref, () => ({ getContent: () => viewRef.current?.state.doc.toString() ?? '' }), []);
  useLayoutEffect(() => { callbacks.current = props; });

  useLayoutEffect(() => {
    const slots = compartments.current;
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        extensions: [
          theme, EditorView.lineWrapping, markdown(), history(),
          keymap.of([...historyKeymap, ...defaultKeymap]),
          EditorView.contentAttributes.of({
            'aria-label': 'Segment direction', 'aria-multiline': 'true',
            autocapitalize: 'sentences', autocorrect: 'on', writingsuggestions: 'false',
          }),
          slots.autocomplete.of([]), slots.editable.of([]), slots.placeholder.of([]),
          EditorView.updateListener.of(update => {
            if (update.docChanged && update.transactions.some(tr => tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.isUserEvent('move'))) {
              callbacks.current.onChange(update.state.doc.toString());
            }
            const next = suggestionState(update.state);
            setStatus(previous => previous.suggestion === next.suggestion && previous.loading === next.loading ? previous : next);
          }),
        ],
      }),
    });
    viewRef.current = view;
    const beforeSignIn = () => dismissSuggestion(view);
    window.addEventListener('aistory:before-signin', beforeSignIn);
    return () => {
      window.removeEventListener('aistory:before-signin', beforeSignIn);
      viewRef.current = null;
      restored.current = false;
      view.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !props.ready || restored.current) return;
    restored.current = true;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: props.initialValue }, annotations: Transaction.addToHistory.of(false) });
  }, [props.ready, props.initialValue]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    dismissSuggestion(view);
    view.dispatch({ effects: compartments.current.autocomplete.reconfigure(props.autocompleteEnabled
      ? inlineSuggestion((before, after, signal) => callbacks.current.fetchCompletion(before, after, signal)) : []) });
  }, [props.autocompleteEnabled, props.scope]);

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: compartments.current.editable.reconfigure([
      EditorState.readOnly.of(props.disabled), EditorView.editable.of(!props.disabled),
      EditorView.contentAttributes.of({ 'aria-disabled': String(props.disabled) }),
    ]) });
  }, [props.disabled]);

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: compartments.current.placeholder.reconfigure([
      placeholder(props.placeholder), EditorView.contentAttributes.of({ 'aria-placeholder': props.placeholder }),
    ]) });
  }, [props.placeholder]);

  const run = (action: (view: EditorView) => unknown) => {
    const view = viewRef.current;
    if (view) { view.focus(); action(view); }
  };
  const buttonClass = 'min-h-9 rounded px-2 text-xs text-primary hover:bg-muted disabled:opacity-60 sm:min-h-7';
  const keepFocus = (event: React.PointerEvent | React.MouseEvent) => event.preventDefault();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="flex shrink-0 flex-wrap items-center gap-x-2">
        {props.children}
        {props.autocompleteEnabled && (
          <div role="toolbar" aria-label="Autocomplete" className="autocomplete-toolbar ml-auto flex flex-wrap items-center justify-end gap-1">
            {status.suggestion ? <>
              <button type="button" className={buttonClass} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => run(view => acceptSuggestion(view, 'all'))}>Accept suggestion <kbd>Tab</kbd></button>
              <button type="button" className={buttonClass} title="Ctrl/Cmd+Right" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => run(view => acceptSuggestion(view, 'word'))}>Word</button>
              <button type="button" className={buttonClass} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => run(dismissSuggestion)}>Dismiss</button>
            </> : <>
              <button type="button" className={buttonClass} title="Alt+Backslash" disabled={status.loading} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => run(triggerSuggestion)}>{status.loading ? 'Thinking…' : 'Suggest'}</button>
              {status.loading && <button type="button" className={buttonClass} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => run(dismissSuggestion)}>Cancel</button>}
            </>}
          </div>
        )}
      </div>
      <div ref={host} className={`min-h-0 flex-1 overflow-hidden rounded-md border border-input text-sm shadow-sm focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40 ${props.disabled ? 'bg-muted opacity-60' : 'bg-background'}`} />
      <div className="sr-only" role="status" aria-live="polite">
        {status.suggestion ? `Suggestion: ${status.suggestion.text}. Press Tab to accept or Escape to dismiss.` : status.loading ? 'Loading suggestion.' : ''}
      </div>
    </div>
  );
}

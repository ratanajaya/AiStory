import { Facet, Prec, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { advanceSuggestion, isEndOfLineContext, nextWordChunk } from "@/lib/editor/suggestion";
import { AUTOCOMPLETE_DELAY_MS, AUTOCOMPLETE_MIN_DRAFT_LENGTH } from '@/lib/autocomplete';

export type Suggestion = { text: string; pos: number };
export type FetchCompletion = (before: string, after: string, signal: AbortSignal) => Promise<string>;

export const setSuggestion = StateEffect.define<Suggestion | null>();
const setSuggestionLoading = StateEffect.define<boolean>();

export const KEYS = {
  trigger: "Alt-\\",
  acceptAll: "Tab",
  acceptWord: "Mod-ArrowRight",
  dismiss: "Escape",
};

const fetcherFacet = Facet.define<FetchCompletion, FetchCompletion | null>({
  combine: (values) => values[0] ?? null,
});

const suggestionField = StateField.define<Suggestion | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSuggestion)) return e.value;
    if (!value) return null;

    let next: Suggestion | null = value;
    if (tr.docChanged) {
      // Type-through: a single insertion at the ghost position that matches its start.
      next = null;
      let changes = 0;
      tr.changes.iterChanges((fromA, toA, _fromB, toB, inserted) => {
        changes++;
        if (fromA === value.pos && toA === value.pos) {
          const rest = advanceSuggestion(value.text, inserted.toString());
          if (rest) next = { text: rest, pos: toB };
        }
      });
      if (changes !== 1) next = null;
    }
    if (next) {
      const sel = tr.state.selection.main;
      if (!sel.empty || sel.head !== next.pos) next = null;
    }
    return next;
  },
});

const loadingField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSuggestionLoading)) return e.value;
    if (tr.docChanged || tr.selection) return false;
    return value;
  },
});

class GhostWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: GhostWidget) {
    return other.text === this.text;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "cm-ghost";
    span.textContent = this.text;
    span.setAttribute('aria-hidden', 'true');
    span.title = "Tap or press Tab to accept";
    // Keep focus (and the phone keyboard) in the editor, then accept on tap/click.
    span.addEventListener("pointerdown", (e) => e.preventDefault());
    span.addEventListener("mousedown", (e) => e.preventDefault());
    span.addEventListener("click", (e) => {
      e.preventDefault();
      acceptSuggestion(view, "all");
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

const ghostDecorations = EditorView.decorations.of((view) => {
  const s = view.state.field(suggestionField, false);
  // Hidden while an IME composition is active (e.g. Android keyboards); ghost text would disrupt it.
  if (!s || view.composing) return Decoration.none;
  return Decoration.set([Decoration.widget({ widget: new GhostWidget(s.text), side: 1 }).range(s.pos)]);
});

const CODE_NODES = new Set(["FencedCode", "CodeBlock", "InlineCode", "CodeText", "HTMLBlock", "CommentBlock"]);

function inCode(state: EditorState, pos: number) {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (CODE_NODES.has(node.name)) return true;
  }
  return false;
}

function canAutoTrigger(state: EditorState): boolean {
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  if (!isEndOfLineContext(state.sliceDoc(sel.head, line.to))) return false;
  if (state.sliceDoc(Math.max(0, sel.head - 400), sel.head).trim().length < AUTOCOMPLETE_MIN_DRAFT_LENGTH) return false;
  return !inCode(state, sel.head);
}

/** Requests suggestions after a typing pause (and on demand), and cancels stale requests. */
const completionPlugin = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | null = null;
    controller: AbortController | null = null;
    destroyed = false;
    composing = false;

    constructor(readonly view: EditorView) {}

    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet) this.cancel();
      const userEdit = u.transactions.some((tr) =>
        (tr.isUserEvent("input") && !tr.isUserEvent('input.complete')) || tr.isUserEvent("delete"));
      if (u.docChanged && userEdit && !this.composing && !u.state.field(suggestionField) && canAutoTrigger(u.state)) {
        this.schedule();
      }
    }

    schedule() {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.request(), AUTOCOMPLETE_DELAY_MS);
    }

    cancel() {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (!this.controller) return;
      this.controller.abort();
      this.controller = null;
    }

    async request() {
      this.timer = null;
      const view = this.view;
      const fetchCompletion = view.state.facet(fetcherFacet);
      if (!fetchCompletion || view.composing || this.composing || !view.hasFocus || this.destroyed) return;
      const state = view.state;
      const sel = state.selection.main;
      if (!sel.empty || state.readOnly) return;
      const before = state.sliceDoc(Math.max(0, sel.head - 2000), sel.head);
      const after = state.sliceDoc(sel.head, Math.min(state.doc.length, sel.head + 400));
      if (!before.trim()) return;

      this.controller?.abort();
      const controller = new AbortController();
      this.controller = controller;
      const docAtRequest = state.doc;
      view.dispatch({ effects: setSuggestionLoading.of(true) });
      try {
        const text = await fetchCompletion(before, after, controller.signal);
        if (controller.signal.aborted || this.destroyed) return;
        const now = view.state;
        // Only show it if nothing moved while we waited.
        const unchanged =
          view.hasFocus && now.doc === docAtRequest && now.selection.main.empty && now.selection.main.head === sel.head;
        view.dispatch({
          effects: [
            setSuggestionLoading.of(false),
            ...(unchanged && text ? [setSuggestion.of({ text, pos: sel.head })] : []),
          ],
        });
      } catch {
        if (!controller.signal.aborted && !this.destroyed) view.dispatch({ effects: setSuggestionLoading.of(false) });
      } finally {
        if (this.controller === controller) this.controller = null;
      }
    }

    destroy() {
      this.destroyed = true;
      this.cancel();
    }
  },
);

export function acceptSuggestion(view: EditorView, mode: "all" | "word"): boolean {
  const s = view.state.field(suggestionField, false);
  if (!s || view.composing || view.state.readOnly || !view.state.selection.main.empty || view.state.selection.main.head !== s.pos) return false;
  const insert = mode === "all" ? s.text : nextWordChunk(s.text);
  const rest = s.text.slice(insert.length);
  const end = s.pos + insert.length;
  view.dispatch({
    changes: { from: s.pos, insert },
    selection: { anchor: end },
    effects: setSuggestion.of(rest ? { text: rest, pos: end } : null),
    userEvent: "input.complete",
    scrollIntoView: true,
  });
  return true;
}

export function dismissSuggestion(view: EditorView): boolean {
  const plugin = view.plugin(completionPlugin);
  const active = view.state.field(suggestionField, false) || plugin?.timer || plugin?.controller;
  if (!active) return false;
  plugin?.cancel();
  view.dispatch({ effects: [setSuggestion.of(null), setSuggestionLoading.of(false)] });
  return true;
}

/** Requests a suggestion at the cursor right away (Alt+\ or the mobile "Suggest" button). */
export function triggerSuggestion(view: EditorView): boolean {
  const plugin = view.plugin(completionPlugin);
  if (!plugin) return false;
  dismissSuggestion(view);
  void plugin.request();
  return true;
}

/** Ghost-text autocomplete. Put it in a Compartment to switch it on and off. */
export function inlineSuggestion(fetchCompletion: FetchCompletion): Extension {
  return [
    fetcherFacet.of(fetchCompletion),
    suggestionField,
    loadingField,
    ghostDecorations,
    completionPlugin,
    EditorView.domEventHandlers({
      blur: (_event, view) => {
        dismissSuggestion(view);
        const plugin = view.plugin(completionPlugin);
        if (plugin) plugin.composing = false;
        return false;
      },
      compositionstart: (_event, view) => {
        dismissSuggestion(view);
        const plugin = view.plugin(completionPlugin);
        if (plugin) plugin.composing = true;
        return false;
      },
      compositionend: (_event, view) => {
        const plugin = view.plugin(completionPlugin);
        if (plugin) {
          plugin.composing = false;
          if (canAutoTrigger(view.state)) plugin.schedule();
        }
        return false;
      },
    }),
    Prec.highest(
      keymap.of([
        { key: KEYS.acceptAll, run: (v) => acceptSuggestion(v, "all") },
        { key: KEYS.acceptWord, run: (v) => acceptSuggestion(v, "word") },
        { key: KEYS.dismiss, run: dismissSuggestion },
        { key: KEYS.trigger, run: triggerSuggestion, preventDefault: true },
      ]),
    ),
  ];
}

/** Reads suggestion state safely even when the extension is switched off. */
export function suggestionState(state: EditorState) {
  return {
    suggestion: state.field(suggestionField, false) ?? null,
    loading: state.field(loadingField, false) ?? false,
  };
}

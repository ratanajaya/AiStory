const MAX_COMPLETION_CHARS = 240;

/** Normalises a raw model completion so it can be inserted at the cursor as ghost text. */
export function cleanCompletion(raw: string, before: string, after: string): string {
  let s = raw.replace(/\r/g, "");

  // Drop wrapping quotes/backticks the model sometimes adds.
  const wrapped = s.trim().match(/^(["'`“])([\s\S]*)(["'`”])$/);
  if (wrapped && !before.trimEnd().endsWith(wrapped[1])) s = wrapped[2];
  s = s.replace(/<\/?CURSOR\/?>/g, "");

  // Single line only.
  const firstBreak = s.search(/\n/);
  if (firstBreak === 0) return "";
  if (firstBreak > 0) s = s.slice(0, firstBreak);

  // Whitespace at the join: never double up spaces. Letter-to-letter joins are left to the
  // model (it may be finishing a word), but a new word after punctuation needs a space.
  if (/\s$/.test(before) || before === "") s = s.replace(/^[ \t]+/, "");
  else s = s.replace(/^[ \t]+/, " ");
  if (/[.,;:!?)\]]$/.test(before) && /^[\p{L}\p{N}]/u.test(s)) s = ` ${s}`;
  s = s.replace(/[ \t]+$/, "");

  if (!s.trim()) return "";

  // Don't suggest something that is already right after the cursor.
  const afterTrim = after.replace(/^[ \t]+/, "");
  if (afterTrim && afterTrim.startsWith(s.trim())) return "";

  // Trim any overlap between the end of the suggestion and the text after the cursor.
  const firstLineAfter = afterTrim.split("\n")[0];
  for (let k = Math.min(s.length, firstLineAfter.length); k >= 3; k--) {
    if (s.endsWith(firstLineAfter.slice(0, k))) {
      s = s.slice(0, s.length - k).replace(/[ \t]+$/, "");
      break;
    }
  }

  if (Array.from(s).length > MAX_COMPLETION_CHARS) {
    const cut = Array.from(s).slice(0, MAX_COMPLETION_CHARS).join('');
    const lastSpace = cut.lastIndexOf(" ");
    s = lastSpace > 20 ? cut.slice(0, lastSpace) : cut;
  }
  return s.trim() ? s : "";
}

/**
 * Type-through: if the user typed text that matches the start of the suggestion,
 * return what's left of it. Returns null if the typed text diverges or consumes it entirely.
 */
export function advanceSuggestion(suggestion: string, typed: string): string | null {
  if (!typed || !suggestion.startsWith(typed)) return null;
  const rest = suggestion.slice(typed.length);
  return rest.length > 0 ? rest : null;
}

/** The next word of a suggestion (with its leading whitespace and attached punctuation). */
export function nextWordChunk(suggestion: string): string {
  const m = suggestion.match(/^\s*\S+/);
  return m ? m[0] : suggestion;
}

/** Whether the rest of the line after the cursor allows an automatic suggestion. */
export function isEndOfLineContext(restOfLine: string): boolean {
  return /^[\s)\]"'”’.,!?;:*_`]*$/.test(restOfLine);
}

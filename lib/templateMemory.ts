import type { LongTermMemoryState } from '@/types';
import {
  createEmptyLongTermMemoryState,
  normalizeLongTermMemoryState,
  validateLongTermMemoryContent,
} from '@/lib/bookMemory';

export function validateTemplateLongTermMemory(input: unknown):
  | { ok: true; value: LongTermMemoryState | null }
  | { ok: false; message: string } {
  if (input == null) return { ok: true, value: null };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, message: 'Long-term memory must be a memory state object or null.' };
  }
  const content = validateLongTermMemoryContent((input as { content?: unknown }).content);
  if (!content.ok) return content;
  return { ok: true, value: normalizeLongTermMemoryState(input) };
}

// Template checkpoints and revisions never belong to a newly created book.
export function createBookMemoryFromTemplate(input: unknown): LongTermMemoryState {
  return {
    ...createEmptyLongTermMemoryState(),
    content: normalizeLongTermMemoryState(input).content,
  };
}

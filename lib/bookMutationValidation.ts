import { Chapter, MemoryProposalSource, SegmentSummary, StorySegment } from '@/types';
import { validateLlmConfig } from '@/lib/llmSettings';
import { isNarrationMode } from '@/lib/narrationModes';
import _util from '@/utils/_util';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export function isMemoryProposalSource(value: unknown): value is MemoryProposalSource {
  if (!isRecord(value)) return false;
  if (value.mode === 'prompt') {
    return value.contextFingerprint === null
      || (typeof value.contextFingerprint === 'string' && /^[a-f0-9]{64}$/.test(value.contextFingerprint));
  }
  return (value.mode === 'incremental' || value.mode === 'full')
    && (value.previousThroughSegmentId === null || typeof value.previousThroughSegmentId === 'string')
    && typeof value.throughSegmentId === 'string'
    && typeof value.fingerprint === 'string';
}

export function parseMemoryEdit(value: unknown) {
  if (!isRecord(value) || !isNonEmptyString(value.prompt) || typeof value.includeStoryContext !== 'boolean') return null;
  return { prompt: value.prompt.trim(), includeStoryContext: value.includeStoryContext };
}

export function parseBookDraft(value: unknown): { draftOutline: string } | null {
  if (!isRecord(value) || typeof value.draftOutline !== 'string' || value.draftOutline.length > 65_536) return null;
  return { draftOutline: _util.toInputString(value.draftOutline) };
}

export function parseStorySegment(value: unknown): StorySegment | null {
  if (!isRecord(value)
    || !isNonEmptyString(value.id)
    || typeof value.day !== 'number'
    || !Number.isFinite(value.day)
    || !isNonEmptyString(value.role)
    || typeof value.content !== 'string') {
    return null;
  }

  if ((value.excludeFromPrevStory !== undefined && typeof value.excludeFromPrevStory !== 'boolean')
    || (value.toSummarize !== undefined && typeof value.toSummarize !== 'boolean')
    || (value.segmentSummaryId !== undefined && !isNonEmptyString(value.segmentSummaryId))
    || (value.chapterId !== undefined && !isNonEmptyString(value.chapterId))
    || (value.narrationMode !== undefined && !isNarrationMode(value.narrationMode))) {
    return null;
  }

  const narrationModel = value.narrationModel == null
    ? null
    : validateLlmConfig(value.narrationModel);
  if (narrationModel !== null && (!narrationModel.ok || !narrationModel.value)) {
    return null;
  }

  return {
    id: value.id,
    day: value.day,
    role: value.role,
    content: value.content,
    ...(value.excludeFromPrevStory !== undefined && { excludeFromPrevStory: value.excludeFromPrevStory }),
    ...(value.toSummarize !== undefined && { toSummarize: value.toSummarize }),
    ...(value.segmentSummaryId !== undefined && { segmentSummaryId: value.segmentSummaryId }),
    ...(value.chapterId !== undefined && { chapterId: value.chapterId }),
    ...(value.narrationMode !== undefined && { narrationMode: value.narrationMode }),
    ...(narrationModel !== null && narrationModel.ok && narrationModel.value && { narrationModel: narrationModel.value }),
  };
}

export function parseSegmentSummary(value: unknown): SegmentSummary | null {
  if (!isRecord(value) || !isNonEmptyString(value.id) || typeof value.content !== 'string') {
    return null;
  }

  return { id: value.id, content: value.content };
}

export function parseChapter(value: unknown): Chapter | null {
  if (!isRecord(value)
    || !isNonEmptyString(value.id)
    || !isNonEmptyString(value.title)
    || !isNonEmptyString(value.summary)) {
    return null;
  }

  return { id: value.id, title: value.title, summary: value.summary };
}

export function parseSegmentIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isNonEmptyString)) {
    return null;
  }

  const ids = [...new Set(value)];
  return ids.length === value.length ? ids : null;
}

export function parseActiveStatus(value: unknown): { isActive: boolean } | null {
  if (!isRecord(value) || typeof value.isActive !== 'boolean'
    || Object.keys(value).some(key => key !== 'isActive')) return null;
  return { isActive: value.isActive };
}

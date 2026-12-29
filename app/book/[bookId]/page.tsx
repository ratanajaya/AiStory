'use client';

import type { BeforeSignInDetail } from '@/lib/guestSignInClient';
import ReleaseBookButton from '@/app/book/_components/ReleaseBookButton';
import TrialActionNotice from '@/app/_components/TrialActionNotice';

import { useEffect, useState, use } from 'react';
import { Book, Chapter, NarrationMode, SegmentSummary, StorySegment, StorySegmentCandidate, StorySegmentCandidateVersion, Template } from '@/types';
import { useFetcher } from '@/components/FetcherProvider';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { Button } from '@/components/Button';
import { useAlert } from '@/components/AlertBox';
import _util from '@/utils/_util';
import { streamAiRequest, AiStreamError } from '@/lib/aiStreamClient';
import { formatErrorDetail } from '@/lib/errorClient';
import BookAudioControl from '../_components/BookAudioControl';
import { BookAudioProvider } from '@/app/book/_components/BookAudioProvider';
import SegmentDisplay from '../_components/SegmentDisplay';
import ChapterDisplay from '../_components/ChapterDisplay';
import StatusBar, { StatusBarProps } from '../_components/StatusBar';
import useDebugPanel from '../_components/useDebugPanel';
import useInputPanel from '../_components/useInputPanel';
import SegmentEnhancerModal from '../_components/SegmentEnhancerModal';
import SegmentSummarizerModal from '../_components/SegmentSummarizerModal';
import ChapterWrapperModal from '../_components/ChapterWrapperModal';
import BookNameEditor from '../_components/BookNameEditor';
import BookChat from '../_components/BookChat';
import _constant from '@/utils/_constant';
import { BookUIModel } from '@/types/extendedTypes';
import { createNarrationRequest } from '@/lib/narrationRequest';
import { narrationModes } from '@/lib/narrationModes';
import useStarterNarration from '@/app/book/_components/useStarterNarration';
import SegmentCandidateDisplay from '@/app/book/_components/SegmentCandidateDisplay';
import LongTermMemoryModal from '../_components/LongTermMemoryModal';
import useArcDraft from '../_components/arc/useArcDraft';
import ArcComposerModal from '../_components/arc/ArcComposerModal';
import ArcPlanEditor from '../_components/arc/ArcPlanEditor';
import ArcDraftStrip from '../_components/arc/ArcDraftStrip';
import ArcDraftSegments from '../_components/arc/ArcDraftSegments';
import {
  createEmptyLongTermMemoryState,
  normalizeLongTermMemoryState,
} from '@/lib/bookMemory';

interface PageProps {
  params: Promise<{ bookId: string }>;
}

const replaceCandidateVersion = (
  versions: StorySegmentCandidateVersion[],
  contentIndex: number,
  updates: Partial<StorySegmentCandidateVersion>,
) => {
  return versions.map((version, index) => index === contentIndex ? { ...version, ...updates } : version);
};

const normalizeStoredOutline = (content: string) => content.replace(/^OUTLINE:\s*/i, '').trim();

const emptyBookModel: BookUIModel = {
  bookId: '',
  templateId: '',
  name: null,
  storySegments: [],
  segmentSummaries: [],
  chapters: [],
  longTermMemory: createEmptyLongTermMemoryState(),
}

export default function BookPage({ params }: PageProps) {
  const { bookId } = use(params);
  return <BookAudioProvider key={bookId} bookId={bookId}><BookPageContent bookId={bookId} /></BookAudioProvider>;
}

function BookPageContent({ bookId }: { bookId: string }) {
  const [bookUiModel, setBookUiModel] = useState<BookUIModel>(emptyBookModel);
  const [template, setTemplate] = useState<Template | null>(null);
  const [loading, setLoading] = useState(true);
  const { fetcher } = useFetcher();
  const { showAlert } = useAlert();

  //#region UI State
  const [sbp, setSbp] = useState<StatusBarProps>({
    loading: false,
    text: '',
  });
  const [segmentCandidate, setSegmentCandidate] = useState<StorySegmentCandidate | null>(null);
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [candidateSaving, setCandidateSaving] = useState(false);

  const [enhancer, setEnhancer] = useState({
    visible: false,
    mode: null as 'segment' | 'candidate' | null,
    segmentId: null as string | null,
    candidateContentIndex: 0,
  });

  const [summarizer, setSummarizer] = useState({
    visible: false,
    placeholder: '',
  });

  const [chapterWrapper, setChapterWrapper] = useState({
    visible: false,
    segments: [] as StorySegment[],
  });
  const [memoryVisible, setMemoryVisible] = useState(false);
  const [arcComposerOpen, setArcComposerOpen] = useState(false);
  const [arcPlanOpen, setArcPlanOpen] = useState(false);
  //#endregion
  
  const debugPanel = useDebugPanel({
    book: bookUiModel,
  });

  const starter = useStarterNarration({
    ready: !loading,
    book: bookUiModel,
    template,
    onStatusChange: setSbp,
    onSaved: (segment) => setBookUiModel(prev => ({
      ...prev,
      storySegments: prev.storySegments.some(item => item.id === segment.id)
        ? prev.storySegments : [...prev.storySegments, segment],
    })),
  });


  // A story arc drafts segments beside the book; while it exists the committed story is locked.
  const arc = useArcDraft({
    ready: !loading,
    book: bookUiModel,
    template,
    onStatusChange: setSbp,
    onCommitted: (segments) => setBookUiModel(prev => ({
      ...prev,
      storySegments: [...prev.storySegments, ...segments],
    })),
  });
  const arcActive = arc.draft !== null || arc.busy !== null || arc.running;

  const { element: inputPanelElement, getUserInput, flushDraft } = useInputPanel({
    ready: !loading,
    disabled: starter.pending || releaseBusy,
    modeDisabled: loading || sbp.loading || candidateSaving || segmentCandidate !== null,
    inputTag: _constant.inputTag,
    book: bookUiModel,
  });


  useEffect(() => {
    const beforeSignIn = (event: Event) => {
      const handoff = event as CustomEvent<BeforeSignInDetail>;
      if (releaseBusy || starter.pending || sbp.loading || candidateSaving || segmentCandidate || enhancer.visible || summarizer.visible || chapterWrapper.visible || memoryVisible || arc.blocksSignIn) {
        handoff.preventDefault();
        showAlert('Finish generation and save or dismiss open edits before signing in.', { type: 'info' });
        return;
      }
      handoff.detail.pending.push(flushDraft().catch((error) => {
        showAlert('Could not save your draft. Please retry sign-in.', { type: 'error' });
        throw error;
      }));
    };
    window.addEventListener('aistory:before-signin', beforeSignIn);
    return () => window.removeEventListener('aistory:before-signin', beforeSignIn);
  }, [releaseBusy, starter.pending, sbp.loading, candidateSaving, segmentCandidate, enhancer.visible, summarizer.visible, chapterWrapper.visible, memoryVisible, arc.blocksSignIn, flushDraft, showAlert]);

  const createSegment = async (segment: StorySegment) => {
    try {
      await fetcher(`/api/books/${bookId}/segments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ segment }),
        errorMessage: 'Failed to save segment',
      });
      return true;
    } catch {
      return false;
    }
  };

  const updateSegment = async (segment: StorySegment) => {
    try {
      await fetcher(`/api/books/${bookId}/segments/${segment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(segment),
        errorMessage: 'Failed to update segment',
      });
      return true;
    } catch {
      return false;
    }
  };

  const deleteSegment = async (segmentId: string) => {
    try {
      await fetcher(`/api/books/${bookId}/segments/${segmentId}`, {
        method: 'DELETE',
        errorMessage: 'Failed to delete segment',
      });
      return true;
    } catch {
      return false;
    }
  };

  useEffect(() => {
    const fetchBook = async () => {
      try {
        setLoading(true);        
        const data = await fetcher<Book>(`/api/books/${bookId}`, {
          errorMessage: 'Failed to fetch book',
        });
        setBookUiModel({
          ...data,
          longTermMemory: normalizeLongTermMemoryState(data.longTermMemory),
        });
        const templateData = await fetcher<any>(`/api/templates/${data.templateId}/merged`, {
          errorMessage: 'Failed to fetch template',
        });
        setTemplate(templateData);
      } catch {
      } finally {
        setLoading(false);
      }
    };

    if (bookId) {
      fetchBook();
    }
  }, [bookId, fetcher]);

  const bookAction = {
    _streamSegmentCandidate: async (options: {
      promptBook: BookUIModel;
      userSegmentContent: string;
      narrationMode: NarrationMode;
      userSegmentId: string;
      idLimitExclusive: string | null;
      appendToExisting: boolean;
      replacesSegmentId?: string;
      candidateId?: string;
      contentIndex?: number;
    }) => {
      if(!template) {
        console.error('Template not loaded');
        return;
      }

      setSbp({
        loading: true,
        text: 'Making call to LLM api...',
      });

      const narrationRequest = createNarrationRequest(template, options.promptBook, options.userSegmentContent, options.idLimitExclusive, options.narrationMode);

      const candidateId = options.candidateId ?? new Date().getTime().toString();
      const contentIndex = options.appendToExisting ? options.contentIndex ?? 0 : 0;

      if (options.appendToExisting) {
        setSegmentCandidate(prev => {
          if (!prev || prev.id !== candidateId) {
            return prev;
          }

          return {
            ...prev,
            versions: [...prev.versions, { content: '', narrationModel: null }],
            selectedContentIndex: contentIndex,
            isLoading: true,
          };
        });
      } else {
        setSegmentCandidate({
          id: candidateId,
          userSegmentId: options.userSegmentId,
          narrationMode: options.narrationMode,
          replacesSegmentId: options.replacesSegmentId,
          versions: [{ content: '', narrationModel: null }],
          selectedContentIndex: 0,
          isLoading: true,
        });
      }
    
      try {
        const finalContent = await streamAiRequest(
          narrationRequest,
          {
            onModel: (narrationModel) => {
              setSegmentCandidate(prev => prev?.id === candidateId ? {
                ...prev,
                versions: replaceCandidateVersion(prev.versions, contentIndex, { narrationModel }),
              } : prev);
            },
            onChunk: (chunk) => {
              setSegmentCandidate(prev => {
                if (!prev || prev.id !== candidateId) {
                  return prev;
                }

                const currentContent = prev.versions[contentIndex]?.content ?? '';

                return {
                  ...prev,
                  versions: replaceCandidateVersion(prev.versions, contentIndex, { content: currentContent + chunk }),
                };
              });
            },
          },
        );

        setSbp({
          loading: false,
          text: 'AI response complete',
        });

        setSegmentCandidate(prev => {
          if (!prev || prev.id !== candidateId) {
            return prev;
          }

          return {
            ...prev,
            versions: replaceCandidateVersion(prev.versions, contentIndex, { content: finalContent }),
            selectedContentIndex: contentIndex,
            isLoading: false,
          };
        });

      } catch (err) {
        const envelope = err instanceof AiStreamError ? err.envelope : undefined;
        const message = err instanceof Error ? err.message : 'AI request failed';
        showAlert(message, { type: 'error', detail: formatErrorDetail(envelope) });
        setSbp({
          loading: false,
          text: 'Error occurred while streaming response',
        });

        setSegmentCandidate(prev => {
          if (!prev || prev.id !== candidateId) {
            return prev;
          }

          const currentContent = prev.versions[contentIndex]?.content ?? '';
          if (!_util.isNullOrWhitespace(currentContent)) {
            return {
              ...prev,
              isLoading: false,
              selectedContentIndex: contentIndex,
            };
          }

          const nextVersions = prev.versions.filter((_, index) => index !== contentIndex);
          if (nextVersions.length === 0) {
            return null;
          }

          return {
            ...prev,
            versions: nextVersions,
            selectedContentIndex: Math.min(prev.selectedContentIndex, nextVersions.length - 1),
            isLoading: false,
          };
        });
      }
    },
    _applyNarration: async (userSegmentContent: string, idLimitExclusive: string | null, narrationMode: NarrationMode) => {
      if(!template) {
        console.error('Template not loaded');
        return;
      }

      const promptBook = bookUiModel;
      const userSegment: StorySegment = {
        id: new Date().getTime().toString(),
        day: 0,
        content: userSegmentContent,
        role: 'user',
        narrationMode,
      };

      if (!await createSegment(userSegment)) {
        return;
      }

      setBookUiModel(prev => ({
        ...prev,
        storySegments: [...prev.storySegments, userSegment],
      }));

      await bookAction._streamSegmentCandidate({
        promptBook,
        userSegmentContent,
        narrationMode,
        userSegmentId: userSegment.id,
        idLimitExclusive,
        appendToExisting: false,
      });
    },
    retrySegmentCandidate: async () => {
      if (!segmentCandidate) {
        return;
      }

      const sourceUserSegment = bookUiModel.storySegments.find(seg => seg.id === segmentCandidate.userSegmentId);
      if (!sourceUserSegment || sourceUserSegment.role !== 'user') {
        showAlert('Source user segment not found for this candidate');
        return;
      }

      await bookAction._streamSegmentCandidate({
        promptBook: bookUiModel,
        userSegmentContent: segmentCandidate.narrationMode === undefined || segmentCandidate.narrationMode === 'outline'
          ? normalizeStoredOutline(sourceUserSegment.content) : sourceUserSegment.content.trim(),
        narrationMode: segmentCandidate.narrationMode ?? 'outline',
        userSegmentId: sourceUserSegment.id,
        idLimitExclusive: segmentCandidate.replacesSegmentId ?? null,
        appendToExisting: true,
        candidateId: segmentCandidate.id,
        contentIndex: segmentCandidate.versions.length,
        replacesSegmentId: segmentCandidate.replacesSegmentId,
      });
    },
    acceptSegmentCandidate: async () => {
      if (!segmentCandidate || candidateSaving) {
        return;
      }

      const selectedVersion = segmentCandidate.versions[segmentCandidate.selectedContentIndex];
      const content = selectedVersion?.content ?? '';
      if (_util.isNullOrWhitespace(content)) {
        showAlert('Candidate response is empty');
        return;
      }

      const originalSegment = segmentCandidate.replacesSegmentId
        ? bookUiModel.storySegments.find(segment => segment.id === segmentCandidate.replacesSegmentId)
        : null;
      if (segmentCandidate.replacesSegmentId && !originalSegment) {
        showAlert('Original segment not found');
        return;
      }

      const assistantSegment: StorySegment = originalSegment
        ? { ...originalSegment, content, narrationModel: selectedVersion?.narrationModel ?? undefined }
        : {
            id: new Date().getTime().toString(),
            day: 0,
            content,
            role: 'assistant',
            ...(selectedVersion?.narrationModel && { narrationModel: selectedVersion.narrationModel }),
          };

      setCandidateSaving(true);
      try {
        const saved = originalSegment
          ? await updateSegment(assistantSegment)
          : await createSegment(assistantSegment);
        if (!saved) return;

        setBookUiModel(prev => ({
          ...prev,
          storySegments: originalSegment
            ? prev.storySegments.map(segment => segment.id === originalSegment.id ? assistantSegment : segment)
            : [...prev.storySegments, assistantSegment],
        }));
        setSegmentCandidate(prev => prev?.id === segmentCandidate.id ? null : prev);
      } finally {
        setCandidateSaving(false);
      }
    },
    rejectSegmentCandidate: async () => {
      if (!segmentCandidate || candidateSaving) {
        return;
      }

      if (segmentCandidate.replacesSegmentId) {
        setSegmentCandidate(prev => prev?.id === segmentCandidate.id ? null : prev);
        return;
      }

      const sourceUserSegmentId = segmentCandidate.userSegmentId;
      if (!await deleteSegment(sourceUserSegmentId)) {
        return;
      }

      setBookUiModel(prev => ({
        ...prev,
        storySegments: prev.storySegments.filter(segment => segment.id !== sourceUserSegmentId),
      }));
      setSegmentCandidate(prev => prev?.id === segmentCandidate.id ? null : prev);
    },
    narration: async () => {
      if (segmentCandidate) {
        return;
      }

      const userInput = getUserInput();

      const direction = userInput.input1.trim();
      const narrationMode = userInput.narrationMode ?? 'outline';
      if (!direction) {
        showAlert(narrationModes[narrationMode].emptyMessage);
        return;
      }

      await bookAction._applyNarration(direction, null, narrationMode);
    },
    redoNarration: async (segmentId: string) => {
      const segmentIndex = bookUiModel.storySegments.findIndex(seg => seg.id === segmentId);
      const assistantSegment = bookUiModel.storySegments[segmentIndex];

      if(segmentIndex !== bookUiModel.storySegments.length -1 || assistantSegment?.role !== 'assistant' ) {
        console.error('Can only redo narration for the last assistant segment');
        return;
      }

      const prevUserSegment = bookUiModel.storySegments[segmentIndex -1];
      if(!prevUserSegment || prevUserSegment.role !== 'user') {
        showAlert('Previous segment is not a user segment');
        return;
      }
      
      await bookAction._streamSegmentCandidate({
        promptBook: bookUiModel,
        userSegmentContent: prevUserSegment.narrationMode === undefined || prevUserSegment.narrationMode === 'outline'
          ? normalizeStoredOutline(prevUserSegment.content) : prevUserSegment.content.trim(),
        narrationMode: prevUserSegment.narrationMode ?? 'outline',
        userSegmentId: prevUserSegment.id,
        idLimitExclusive: segmentId,
        appendToExisting: false,
        replacesSegmentId: segmentId,
      });
    },
    summarizeSegments: async (segmentIds: string[], newSummary: SegmentSummary) => {
      try {
        await fetcher(`/api/books/${bookId}/summaries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ segmentIds, summary: newSummary }),
          errorMessage: 'Failed to save segment summary',
        });
      } catch {
        return false;
      }

      setBookUiModel(prev => ({
        ...prev,
        storySegments: prev.storySegments.map(seg => segmentIds.includes(seg.id)
          ? { ...seg, segmentSummaryId: newSummary.id, toSummarize: false }
          : seg),
        segmentSummaries: [...prev.segmentSummaries, newSummary],
      }));
      setSummarizer(prev => ({ ...prev, visible: false }));
      return true;
    },
    wrapChapter: async (segmentIds: string[], newChapter: Chapter) => {
      try {
        await fetcher(`/api/books/${bookId}/chapters`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ segmentIds, chapter: newChapter }),
          errorMessage: 'Failed to save chapter',
        });
      } catch {
        return false;
      }

      setBookUiModel(prev => ({
        ...prev,
        storySegments: prev.storySegments.map(seg => segmentIds.includes(seg.id)
          ? { ...seg, chapterId: newChapter.id }
          : seg),
        chapters: [...prev.chapters, newChapter],
      }));
      setChapterWrapper(prev => ({ ...prev, visible: false }));
      return true;
    }
  }

  const uiAction = {
    updateStorySegment: async (updatedSegment: StorySegment) => {
      if (!await updateSegment(updatedSegment)) {
        return false;
      }

      setBookUiModel(prev => ({
        ...prev,
        storySegments: prev.storySegments.map(msg =>
          msg.id === updatedSegment.id ? updatedSegment : msg
        ),
      }));
      return true;
    },
    deleteStorySegment: async (id: string) => {
      if (!await deleteSegment(id)) {
        return false;
      }

      setBookUiModel(prev => ({
        ...prev,
        storySegments: prev.storySegments.filter(msg => msg.id !== id),
      }));
      return true;
    },
    openChapterWrapper: (segmentId: string) => {
      const segmentIndex = bookUiModel.storySegments.findIndex(s => s.id === segmentId);

      const chapterSegments = bookUiModel.storySegments.filter((s, index) => !s.chapterId && index <= segmentIndex);

      setChapterWrapper({
        visible: true,
        segments: chapterSegments,
      });
    },
    updateChapter: async (updatedChapter: Chapter) => {
      try {
        await fetcher(`/api/books/${bookId}/chapters/${updatedChapter.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updatedChapter),
          errorMessage: 'Failed to update chapter',
        });
      } catch {
        return false;
      }

      setBookUiModel(prev => ({
        ...prev,
        chapters: prev.chapters.map(c => c.id === updatedChapter.id ? updatedChapter : c),
      }));
      return true;
    },
    selectCandidateContent: (contentIndex: number) => {
      setSegmentCandidate(prev => {
        if (!prev || contentIndex < 0 || contentIndex >= prev.versions.length) {
          return prev;
        }

        return {
          ...prev,
          selectedContentIndex: contentIndex,
        };
      });
    },
    updateCandidateContent: (contentIndex: number, content: string) => {
      setSegmentCandidate(prev => {
        if (!prev || contentIndex < 0 || contentIndex >= prev.versions.length) {
          return prev;
        }

        return {
          ...prev,
          versions: replaceCandidateVersion(prev.versions, contentIndex, { content }),
          selectedContentIndex: contentIndex,
        };
      });
    },
  };

  const enhancerSegment = enhancer.segmentId
    ? bookUiModel.storySegments.find(segment => segment.id === enhancer.segmentId) ?? null
    : null;

  if (loading) {
    return <div className="p-8">Loading book...</div>;
  }

  if (_util.isNullOrWhitespace(bookUiModel.bookId)) {
    return <div className="p-8">Book not found</div>;
  }

  const disableStoryAction = releaseBusy || loading || starter.pending || segmentCandidate !== null || arcActive;
  const disableCandidateAction = loading || candidateSaving || (segmentCandidate?.isLoading ?? false);

  return (
    <div className="h-screen bg-background">
      <div className="mx-auto flex h-full w-full max-w-5xl flex-col px-3 py-4 sm:px-4 sm:py-6">
        <div className='flex-1 min-h-0 pt-1'>
          <div className='h-full px-0 py-2 sm:p-3'>
            <div className='flex h-full w-full flex-col'>
              <div className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2 sm:max-[68rem]:pr-10">
                <BookNameEditor
                  disabled={starter.pending || releaseBusy}
                  bookId={bookId}
                  bookName={bookUiModel.name}
                  onNameUpdate={(newName) => {
                    setBookUiModel(prev => ({
                      ...prev,
                      name: newName,
                    }));
                  }}
                  onStatusChange={setSbp}
                />
                <div className="flex flex-wrap justify-end gap-2">
                  <ReleaseBookButton bookId={bookId} onBusyChange={setReleaseBusy}
                    disabled={loading || starter.pending || sbp.loading || candidateSaving || segmentCandidate !== null || enhancer.visible || summarizer.visible || chapterWrapper.visible || memoryVisible || arcActive} />
                  <BookChat book={bookUiModel} template={template} />
                  <Button
                    type="button"
                    variant="outline"
                    size="small"
                    onClick={() => setMemoryVisible(true)}
                    disabled={disableStoryAction}
                  >
                    Memory ({Object.keys(bookUiModel.longTermMemory.content.entries).length} entries,{' '}
                    {(() => {
                      const assistant = bookUiModel.storySegments.filter((segment) => segment.role === 'assistant');
                      const checkpointIndex = bookUiModel.longTermMemory.checkpoint.throughSegmentId
                        ? assistant.findIndex((segment) => segment.id === bookUiModel.longTermMemory.checkpoint.throughSegmentId)
                        : -1;
                      return Math.max(0, assistant.length - checkpointIndex - 1);
                    })()} new)
                  </Button>
                </div>
              </div>
              <PanelGroup 
                direction="vertical"
                className='flex-1'
              >
                <Panel defaultSize={72} minSize={15} order={1} className="relative">
                  {bookUiModel.storySegments.some(seg => seg.toSummarize) && (
                  <div className='absolute top-2 left-1/2 z-10 -translate-x-1/2'>
                    <Button variant='primary'
                      disabled={disableStoryAction}
                      onClick={() => {
                        const assistantSegments = bookUiModel.storySegments.filter(s => s.role === 'assistant');
                        const segmentsToSummarize = assistantSegments.filter(s => s.toSummarize);

                        // Validate that segments to summarize are continuous
                        if (segmentsToSummarize.length > 0) {
                          const firstIndex = assistantSegments.findIndex(s => s.toSummarize);
                          const lastIndex = assistantSegments.map(s => s.toSummarize).lastIndexOf(true);
                          const expectedCount = lastIndex - firstIndex + 1;
                          
                          if (segmentsToSummarize.length !== expectedCount) {
                            showAlert('Segments to summarize must be continuous.');
                            return;
                          }
                        }

                        setSummarizer(prev => ({ ...prev, visible: true }));
                      }}
                    >
                      Summarize
                    </Button>
                  </div>
                  )}
                  <div className='h-full w-full overflow-y-scroll rounded-md border border-border bg-card p-2'>
                    {(() => {
                      // Separate segments by whether they have a chapterId
                      const { segmentsWithoutChapter, segmentsWithChapter } = _util.splitSegmentsWithChapter(bookUiModel.storySegments);
                      
                      // Group segments by chapterId
                      const chapterGroups = segmentsWithChapter.reduce((acc, seg) => {
                        if (!acc[seg.chapterId!]) {
                          acc[seg.chapterId!] = [];
                        }
                        acc[seg.chapterId!].push(seg);
                        return acc;
                      }, {} as Record<string, StorySegment[]>);

                      return (
                        <>
                          {/* Render chapters */}
                          {Object.entries(chapterGroups).map(([chapterId, segments]) => {
                            const chapter = bookUiModel.chapters.find(c => c.id === chapterId);
                            if (!chapter) return null;
                            
                            return (
                              <ChapterDisplay
                                key={chapterId}
                                chapter={chapter}
                                segments={segments}
                                bookId={bookUiModel.bookId}
                                bookName={bookUiModel.name}
                                onChapterUpdate={uiAction.updateChapter}
                                editDisabled={arcActive}
                              />
                            );
                          })}

                          {/* Render segments without chapterId */}
                          {segmentsWithoutChapter.map((seg, index) => {
                            const segmentSummaryIndex = bookUiModel.segmentSummaries.findIndex(s => s.id === seg.segmentSummaryId);

                            const segmentSummary = segmentSummaryIndex >= 0
                              ? bookUiModel.segmentSummaries[segmentSummaryIndex]
                              : null;
                            
                            return (
                              <SegmentDisplay 
                                key={seg.id}
                                index={index}
                                segment={seg}
                                bookId={bookUiModel.bookId}
                                bookName={bookUiModel.name}
                                segmentSummary={segmentSummary}
                                segmentSummaryIndex={segmentSummaryIndex >= 0 ? segmentSummaryIndex : undefined}
                                onUpdateSegment={uiAction.updateStorySegment}
                                onDeleteSegment={uiAction.deleteStorySegment}
                                onEnhanceClick={(chat) => {
                                  setEnhancer({
                                    visible: true,
                                    mode: 'segment',
                                    segmentId: chat.id,
                                    candidateContentIndex: 0,
                                  });
                                }}
                                onWrapChapter={uiAction.openChapterWrapper}
                                onRedoNarration={bookAction.redoNarration}
                                isLastMessage={index === segmentsWithoutChapter.length - 1}
                                disabled={disableStoryAction}
                                allowEditingWhenDisabled={segmentCandidate?.userSegmentId === seg.id && seg.role === 'user'}
                              />
                            );
                          })}

                          {starter.pending && (
                            <div className="my-2 rounded-md border border-border p-3" aria-label="Starter narration" aria-busy={starter.busy}>
                              <p className="text-sm text-muted-foreground">{starter.label}</p>
                              <div className="whitespace-pre-wrap">{starter.preview?.content}</div>
                              {starter.error && <p role="alert" className="mt-2 text-sm text-destructive">{starter.error}</p>}
                              {!starter.busy && <Button size="small" onClick={starter.retry}>{starter.canSave ? 'Retry saving narration' : 'Retry starter narration'}</Button>}
                            </div>
                          )}
                          {segmentCandidate && (
                            <SegmentCandidateDisplay
                              candidate={segmentCandidate}
                              onSelectContent={uiAction.selectCandidateContent}
                              onUpdateContent={uiAction.updateCandidateContent}
                              onTryAgain={bookAction.retrySegmentCandidate}
                              onEnhanceClick={(_candidate: StorySegmentCandidate, contentIndex: number) => {
                                setEnhancer({
                                  visible: true,
                                  mode: 'candidate',
                                  segmentId: null,
                                  candidateContentIndex: contentIndex,
                                });
                              }}
                              onAccept={bookAction.acceptSegmentCandidate}
                              onReject={() => void bookAction.rejectSegmentCandidate()}
                              disabled={disableCandidateAction}
                            />
                          )}
                          {arc.draft && <ArcDraftSegments draft={arc.draft} arc={arc} book={bookUiModel} template={template} onOpenPlan={() => setArcPlanOpen(true)} />}
                        </>
                      );
                    })()}
                  </div>
                  
                  {template && enhancer.visible && enhancer.mode === 'segment' && enhancerSegment && (
                    <SegmentEnhancerModal
                      template={template}
                      book={bookUiModel}
                      segment={enhancerSegment}
                      onClose={() => setEnhancer({
                        visible: false,
                        mode: null,
                        segmentId: null,
                        candidateContentIndex: 0,
                      })}
                      onSave={(segment) => {
                        setEnhancer({
                          visible: false,
                          mode: null,
                          segmentId: null,
                          candidateContentIndex: 0,
                        });
                        void uiAction.updateStorySegment(segment);
                      }}
                    />
                  )}
                  {template && enhancer.visible && enhancer.mode === 'candidate' && segmentCandidate && (
                    <SegmentEnhancerModal
                      template={template}
                      book={bookUiModel}
                      candidate={segmentCandidate}
                      candidateContentIndex={enhancer.candidateContentIndex}
                      onClose={() => setEnhancer({
                        visible: false,
                        mode: null,
                        segmentId: null,
                        candidateContentIndex: 0,
                      })}
                      onSaveCandidate={(content) => {
                        uiAction.updateCandidateContent(enhancer.candidateContentIndex, content);
                        setEnhancer({
                          visible: false,
                          mode: null,
                          segmentId: null,
                          candidateContentIndex: 0,
                        });
                      }}
                    />
                  )}
                  {template && summarizer.visible && (
                    <SegmentSummarizerModal
                      template={template}
                      bookId={bookUiModel.bookId}
                      bookName={bookUiModel.name}
                      segments={bookUiModel.storySegments}
                      segmentSummaries={bookUiModel.segmentSummaries}
                      onClose={() => setSummarizer(prev => ({ ...prev, visible: false }))}
                      onSave={bookAction.summarizeSegments}
                    />
                  )}
                  {template && chapterWrapper.visible && (
                    <ChapterWrapperModal
                      template={template}
                      book={bookUiModel}
                      segments={chapterWrapper.segments}
                      onClose={() => setChapterWrapper(prev => ({ ...prev, visible: false }))}
                      onSave={bookAction.wrapChapter}
                    />
                  )}
                </Panel>
                {arc.draft && (
                  <ArcDraftStrip
                    draft={arc.draft}
                    running={arc.running}
                    busy={arc.busy !== null}
                    onOpenPlan={() => setArcPlanOpen(true)}
                    onPause={arc.pause}
                    onResume={() => void arc.start()}
                    onDiscard={arc.discard}
                    onAccept={arc.accept}
                  />
                )}
                <StatusBar {...sbp} />
                <PanelResizeHandle className='mt-1 mb-1 h-1 bg-border' />
                {inputPanelElement}
              </PanelGroup>
              <div className='h-2'></div>
              <TrialActionNotice kind='text' />
              <div className='flex gap-2'>
                <Button
                  className='h-7 flex-1'
                  onClick={bookAction.narration}
                  disabled={disableStoryAction}
                >
                  SEND
                </Button>
                <Button
                  className='h-7'
                  variant='outline'
                  size='small'
                  onClick={() => setArcComposerOpen(true)}
                  disabled={disableStoryAction || sbp.loading || candidateSaving}
                >
                  ✦ Write an arc
                </Button>
              </div>
            </div>
          </div>
        </div>
        <BookAudioControl
          segments={bookUiModel.storySegments}
          chapters={bookUiModel.chapters}
          bookId={bookUiModel.bookId}
          bookName={bookUiModel.name}
          disabled={loading || starter.pending}
        />
        {debugPanel.element}
        <ArcComposerModal
          open={arcComposerOpen}
          busy={arc.busy === 'planning'}
          onClose={() => setArcComposerOpen(false)}
          onSubmit={async (prompt, checks) => {
            const created = await arc.createPlan(prompt, checks);
            if (created) {
              setArcComposerOpen(false);
              setArcPlanOpen(true);
            }
            return created;
          }}
        />
        {arc.draft && (
          <ArcPlanEditor
            open={arcPlanOpen}
            draft={arc.draft}
            busy={arc.busy !== null}
            running={arc.running}
            onSave={arc.savePlan}
            onSetChecks={arc.setChecks}
            onRedraft={arc.redraft}
            onStart={() => {
              setArcPlanOpen(false);
              void arc.start();
            }}
            onDiscard={async () => {
              const discarded = await arc.discard();
              if (discarded) setArcPlanOpen(false);
              return discarded;
            }}
            onClose={() => setArcPlanOpen(false)}
          />
        )}
        <LongTermMemoryModal
          open={memoryVisible}
          bookId={bookUiModel.bookId}
          memory={bookUiModel.longTermMemory}
          onClose={() => setMemoryVisible(false)}
          onMemoryChange={(longTermMemory) => {
            setBookUiModel((previous) => ({ ...previous, longTermMemory }));
          }}
        />
      </div>
    </div>
  );
}

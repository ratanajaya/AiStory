'use client';

import { useState } from 'react';
import type { ArcDraft, Template } from '@/types';
import type { BookUIModel } from '@/types/extendedTypes';
import { buildBeatContextBook, isBeatWritten, selectedArcVersion } from '@/lib/storyArc';
import { useSignInEditGuard } from '@/lib/useSignInEditGuard';
import SegmentEnhancerModal from '../SegmentEnhancerModal';
import ArcDraftSegment from './ArcDraftSegment';
import type useArcDraft from './useArcDraft';

/** The draft's beats, rendered under the committed story until the arc is accepted. */
export default function ArcDraftSegments({ draft, arc, book, template, onOpenPlan }: {
  draft: ArcDraft;
  arc: ReturnType<typeof useArcDraft>;
  book: BookUIModel;
  template: Template | null;
  onOpenPlan: () => void;
}) {
  const [enhancingBeatId, setEnhancingBeatId] = useState<string | null>(null);
  useSignInEditGuard(enhancingBeatId !== null);

  const beats = draft.plan.beats;
  const disabled = arc.running || arc.busy !== null;
  const enhancingIndex = enhancingBeatId ? beats.findIndex((beat) => beat.id === enhancingBeatId) : -1;
  const enhancing = enhancingIndex >= 0 ? beats[enhancingIndex] : null;
  const enhancingContent = enhancing ? selectedArcVersion(enhancing)?.content ?? null : null;

  return (
    <section className="mt-2 border-t border-dashed border-blue-500/50 pt-2" aria-label="Arc draft segments">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-400">Draft · not in the book until you accept</p>
      {beats.map((beat, index) => {
        const staleSinceIndex = beat.staleSinceBeatId ? beats.findIndex((candidate) => candidate.id === beat.staleSinceBeatId) : -1;
        const canWrite = index === 0 || isBeatWritten(beats[index - 1]);
        return (
          <ArcDraftSegment
            key={beat.id}
            beat={beat}
            index={index}
            total={beats.length}
            ledger={draft.plan.ledger}
            live={arc.live?.beatId === beat.id ? arc.live : null}
            staleSinceIndex={staleSinceIndex >= 0 ? staleSinceIndex : null}
            canWrite={canWrite}
            // Before any prose exists, Redraft in the plan editor covers replanning from the start.
            canReplan={canWrite && (index > 0 || beat.versions.length > 0)}
            replanDiscardsProse={beats.slice(index).some((candidate) => candidate.versions.length > 0)}
            checks={draft.checks}
            disabled={disabled}
            onSelectVersion={(versionIndex) => arc.selectVersion(beat.id, versionIndex)}
            onEditVersion={(versionIndex, content) => arc.editVersion(beat.id, versionIndex, content)}
            onEditDirection={(direction) => arc.editDirection(beat.id, direction)}
            onTryAgain={() => void arc.tryAgain(beat.id)}
            onRewriteFrom={() => void arc.rewriteFrom(beat.id)}
            onReplan={async (note) => {
              const replanned = await arc.replan(beat.id, note);
              if (replanned) onOpenPlan();
              return replanned;
            }}
            onCheck={() => void arc.check(beat.id)}
            onEnhance={() => setEnhancingBeatId(beat.id)}
            onKeep={() => void arc.keep(beat.id)}
          />
        );
      })}
      {template && enhancing && enhancingContent !== null && (
        <SegmentEnhancerModal
          template={template}
          book={buildBeatContextBook(book, draft, enhancingIndex)}
          draftContent={enhancingContent}
          onClose={() => setEnhancingBeatId(null)}
          onSaveDraft={(content) => {
            void arc.editVersion(enhancing.id, enhancing.selectedVersion, content).then((saved) => {
              if (saved) setEnhancingBeatId(null);
            });
          }}
        />
      )}
    </section>
  );
}

'use client';

import type { ArcDraft } from '@/types';
import { isBeatWritten } from '@/lib/storyArc';
import ArcDraftSegment from './ArcDraftSegment';
import type useArcDraft from './useArcDraft';

/** The draft's beats, rendered under the committed story until the arc is accepted. */
export default function ArcDraftSegments({ draft, arc }: {
  draft: ArcDraft;
  arc: ReturnType<typeof useArcDraft>;
}) {
  const beats = draft.plan.beats;
  const disabled = arc.running || arc.busy !== null;
  return (
    <section className="mt-2 border-t border-dashed border-blue-500/50 pt-2" aria-label="Arc draft segments">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-400">Draft · not in the book until you accept</p>
      {beats.map((beat, index) => {
        const staleSinceIndex = beat.staleSinceBeatId ? beats.findIndex((candidate) => candidate.id === beat.staleSinceBeatId) : -1;
        return (
          <ArcDraftSegment
            key={beat.id}
            beat={beat}
            index={index}
            total={beats.length}
            ledger={draft.plan.ledger}
            live={arc.live?.beatId === beat.id ? arc.live : null}
            staleSinceIndex={staleSinceIndex >= 0 ? staleSinceIndex : null}
            canWrite={index === 0 || isBeatWritten(beats[index - 1])}
            disabled={disabled}
            onSelectVersion={(versionIndex) => arc.selectVersion(beat.id, versionIndex)}
            onEditVersion={(versionIndex, content) => arc.editVersion(beat.id, versionIndex, content)}
            onEditDirection={(direction) => arc.editDirection(beat.id, direction)}
            onTryAgain={() => void arc.tryAgain(beat.id)}
            onRewriteFrom={() => void arc.rewriteFrom(beat.id)}
            onKeep={() => void arc.keep(beat.id)}
          />
        );
      })}
    </section>
  );
}

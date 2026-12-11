'use client';

import { Button } from '@/components/Button';
import { ConfirmPopover } from '@/components/ConfirmPopover';
import type { ArcDraft } from '@/types';
import { acceptableBeatCount, beatEndState, nextPendingBeatIndex } from '@/lib/storyArc';

export default function ArcDraftStrip(props: {
  draft: ArcDraft;
  running: boolean;
  busy: boolean;
  onOpenPlan: () => void;
  onPause: () => void;
  onResume: () => void;
  onDiscard: () => Promise<boolean>;
  onAccept: (throughBeatId: string | null) => Promise<boolean>;
}) {
  const { plan } = props.draft;
  const total = plan.beats.length;
  const acceptable = acceptableBeatCount(plan);
  const written = plan.beats.filter((beat) => beat.status === 'written' || beat.status === 'stale').length;
  const writingIndex = plan.beats.findIndex((beat) => beat.status === 'writing');
  const hasPending = nextPendingBeatIndex(plan) >= 0;
  const lastWritten = acceptable > 0 ? plan.beats[acceptable - 1] : null;
  // Where the story stands: the checked values when the last written segment was checked.
  const endState = lastWritten ? beatEndState(lastWritten) : [];
  const ledger = lastWritten
    ? plan.ledger.map((item) => `${item.label || item.id} ${endState.find((entry) => entry.ledgerId === item.id)?.value ?? '?'}`).join(' · ')
    : '';
  const staleThrough = (count: number) => plan.beats.slice(0, count).filter((beat) => beat.status === 'stale').length;
  const idle = !props.running && !props.busy;

  const status = props.running
    ? writingIndex >= 0 ? `Writing ${writingIndex + 1}/${total}` : `Writing · ${written}/${total} done`
    : props.draft.status === 'planned' ? `Plan ready · ${total} segments`
      : props.draft.status === 'ready' ? `Ready to accept · ${total} segments`
        : `Paused · ${written}/${total} written`;

  const acceptButton = (count: number, label: string) => {
    const throughBeatId = count === total ? null : plan.beats[count - 1].id;
    const stale = staleThrough(count);
    const variant = count === total ? 'primary' : 'outline';
    if (stale > 0) {
      return (
        <ConfirmPopover
          message={`${stale} segment${stale === 1 ? ' was' : 's were'} written before an earlier segment changed. Accept anyway?`}
          confirmLabel="Accept anyway"
          onConfirm={() => props.onAccept(throughBeatId)}
        >
          <Button size="small" variant={variant} disabled={!idle}>{label}</Button>
        </ConfirmPopover>
      );
    }
    return <Button size="small" variant={variant} disabled={!idle} onClick={() => void props.onAccept(throughBeatId)}>{label}</Button>;
  };

  return (
    <div className="my-1 rounded-md border border-dashed border-blue-500/60 bg-blue-500/5 px-3 py-2" role="region" aria-label="Arc draft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-xs">
          <div className="truncate font-semibold">Arc draft · {plan.title}</div>
          <div className="text-muted-foreground">
            {status}{ledger && ` · ${ledger}`}{props.draft.checks && ' · checks on'} · book locked until you accept or discard
          </div>
          {!props.running && props.draft.pausedReason && <div className="text-amber-500">{props.draft.pausedReason}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {props.draft.status === 'planned'
            ? <Button size="small" variant="secondary" onClick={props.onOpenPlan}>Review plan</Button>
            : <Button size="small" variant="ghost" onClick={props.onOpenPlan}>Plan</Button>}
          {props.running
            ? <Button size="small" variant="secondary" onClick={props.onPause}>Pause</Button>
            : hasPending && props.draft.status !== 'planned' && (
              <Button size="small" variant="secondary" onClick={props.onResume} disabled={!idle}>Resume</Button>
            )}
          <ConfirmPopover message="Discard this arc draft? The book is unchanged." confirmLabel="Discard" onConfirm={props.onDiscard}>
            <Button size="small" variant="ghost" disabled={!idle}>Discard</Button>
          </ConfirmPopover>
          {acceptable > 0 && acceptable < total && acceptButton(acceptable, `Accept 1–${acceptable}, discard rest`)}
          {acceptable === total && acceptButton(total, 'Accept arc')}
        </div>
      </div>
    </div>
  );
}

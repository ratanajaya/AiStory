'use client';

import { useState } from 'react';
import Markdown from 'react-markdown';
import { Button } from '@/components/Button';
import { Textarea } from '@/components/Textarea';
import type { ArcBeat, ArcLedgerItem, LlmConfig } from '@/types';
import { ARC_LIMITS, selectedArcVersion } from '@/lib/storyArc';
import { useSignInEditGuard } from '@/lib/useSignInEditGuard';
import NarrationModelLabel from '../NarrationModelLabel';

type Editing = 'prose' | 'direction' | null;

const markdownComponents = {
  p: (markdownProps: React.HTMLAttributes<HTMLParagraphElement>) => <p {...markdownProps} className="mb-2 text-justify" />,
};

export default function ArcDraftSegment(props: {
  beat: ArcBeat;
  index: number;
  total: number;
  ledger: ArcLedgerItem[];
  live: { content: string; narrationModel: LlmConfig | null } | null;
  staleSinceIndex: number | null;
  // Earlier beats must be written before this one can be (re)written.
  canWrite: boolean;
  disabled: boolean;
  onSelectVersion: (versionIndex: number) => Promise<boolean>;
  onEditVersion: (versionIndex: number, content: string) => Promise<boolean>;
  onEditDirection: (direction: string) => Promise<boolean>;
  onTryAgain: () => void;
  onRewriteFrom: () => void;
  onKeep: () => void;
}) {
  const { beat } = props;
  const [editing, setEditing] = useState<Editing>(null);
  const [value, setValue] = useState('');
  const [showDirection, setShowDirection] = useState(false);
  useSignInEditGuard(editing !== null);

  const selected = selectedArcVersion(beat);
  const isWriting = props.live !== null;
  const hasProse = selected !== null;
  const label = `${props.index + 1}/${props.total} · ${beat.title}`;
  const state = props.ledger
    .map((item) => `${item.label || item.id} ${beat.stateAfter.find((entry) => entry.ledgerId === item.id)?.value ?? '?'}`)
    .join(' · ');
  const busy = props.disabled || isWriting;

  const startEditing = (kind: Exclude<Editing, null>) => {
    setValue(kind === 'prose' ? selected?.content ?? '' : beat.direction);
    setEditing(kind);
    if (kind === 'direction') setShowDirection(true);
  };

  const saveEdit = async () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const saved = editing === 'prose'
      ? await props.onEditVersion(beat.selectedVersion, trimmed)
      : await props.onEditDirection(trimmed);
    if (saved) setEditing(null);
  };

  if (!hasProse && !isWriting) {
    return (
      <div className="mb-2 rounded-md border border-dashed border-border bg-card/60 px-3 py-2 text-sm" aria-label={`Arc segment ${props.index + 1}, pending`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="text-left text-muted-foreground" onClick={() => setShowDirection((open) => !open)} aria-expanded={showDirection}>
            {label} <span className="text-xs">— {beat.status === 'writing' ? 'starting…' : 'pending'}</span>
          </button>
          <span className="text-xs text-muted-foreground">{state}</span>
        </div>
        {showDirection && <DirectionPanel {...{ beat, editing, value, setValue, busy, startEditing, saveEdit, cancel: () => setEditing(null) }} />}
      </div>
    );
  }

  const content = isWriting ? props.live!.content : selected!.content;
  const model = isWriting ? props.live!.narrationModel : selected!.narrationModel;
  return (
    <div className="mb-3 rounded-md border-2 border-dashed border-blue-500/60 bg-card p-3" aria-label={`Arc segment ${props.index + 1}`} aria-busy={isWriting}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-400">Draft</span>
          <span className="font-semibold">{label}</span>
          {isWriting && <span className="text-xs text-muted-foreground">writing…</span>}
          {!isWriting && beat.status === 'written' && <span className="text-xs text-green-500">✓ written</span>}
          {!isWriting && beat.status === 'pending' && <span className="text-xs text-muted-foreground">will be rewritten</span>}
          {!isWriting && beat.status === 'stale' && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-xs text-amber-500">
              Written before {props.staleSinceIndex !== null ? `segment ${props.staleSinceIndex + 1}` : 'an earlier segment'} changed
            </span>
          )}
        </div>
        <span className="text-xs text-muted-foreground">{state}</span>
      </div>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        {model ? <NarrationModelLabel model={model} /> : <span />}
        {!isWriting && beat.versions.length > 0 && (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <span className="mr-1">Full outline · version</span>
            {beat.versions.map((_, versionIndex) => (
              <button
                key={versionIndex}
                type="button"
                className={`min-w-6 rounded-md border px-1.5 py-0.5 ${versionIndex === beat.selectedVersion ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background text-foreground'}`}
                onClick={() => void props.onSelectVersion(versionIndex)}
                disabled={busy || editing !== null || versionIndex === beat.selectedVersion}
                aria-label={`Select version ${versionIndex + 1} of segment ${props.index + 1}`}
              >
                {versionIndex + 1}
              </button>
            ))}
          </div>
        )}
      </div>

      {editing === 'prose' ? (
        <div>
          <Textarea style={{ fontSize: 'inherit' }} className="mb-2 w-full" value={value} autoSize={{ minRows: 6 }}
            onChange={(event) => setValue(event.target.value)} />
          <div className="flex justify-center gap-2">
            <Button size="small" className="w-24" onClick={() => void saveEdit()} disabled={busy || !value.trim()}>Save</Button>
            <Button size="small" variant="outline" className="w-24" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className={`rounded-md bg-background px-1 py-2 ${beat.status === 'pending' && !isWriting ? 'opacity-60' : ''}`}>
          <Markdown components={markdownComponents}>{content}</Markdown>
        </div>
      )}

      {showDirection && editing !== 'prose' && (
        <DirectionPanel {...{ beat, editing, value, setValue, busy, startEditing, saveEdit, cancel: () => setEditing(null) }} />
      )}

      {!isWriting && editing === null && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button size="small" variant="ghost" onClick={() => startEditing('prose')} disabled={busy || !hasProse}>Edit</Button>
          <Button size="small" variant="ghost" onClick={() => setShowDirection((open) => !open)} aria-expanded={showDirection}>Direction</Button>
          {beat.status === 'stale' && <Button size="small" variant="outline" onClick={props.onKeep} disabled={busy}>Keep as is</Button>}
          <Button size="small" variant="secondary" onClick={props.onTryAgain}
            disabled={busy || !props.canWrite || beat.status === 'pending'}
            title={beat.versions.length >= ARC_LIMITS.versions ? `Keeps the newest ${ARC_LIMITS.versions} versions` : undefined}>
            Try again
          </Button>
          <Button size="small" variant="outline" onClick={props.onRewriteFrom} disabled={busy || !props.canWrite}>↻ Rewrite from here</Button>
        </div>
      )}
    </div>
  );
}

function DirectionPanel(props: {
  beat: ArcBeat;
  editing: Editing;
  value: string;
  setValue: (value: string) => void;
  busy: boolean;
  startEditing: (kind: 'direction') => void;
  saveEdit: () => Promise<void>;
  cancel: () => void;
}) {
  return (
    <div className="mt-2 rounded-md bg-muted/40 p-2 text-xs">
      <div className="mb-1 font-medium text-muted-foreground">Direction (Full outline)</div>
      {props.editing === 'direction' ? (
        <>
          <Textarea size="small" className="mb-2 w-full" value={props.value} autoSize={{ minRows: 4 }} maxLength={ARC_LIMITS.direction}
            onChange={(event) => props.setValue(event.target.value)} />
          <div className="flex justify-end gap-2">
            <Button size="small" onClick={() => void props.saveEdit()} disabled={props.busy || !props.value.trim()}>Save direction</Button>
            <Button size="small" variant="outline" onClick={props.cancel}>Cancel</Button>
          </div>
          <p className="mt-1 text-muted-foreground">The prose is unchanged until you choose Try again or Rewrite from here.</p>
        </>
      ) : (
        <>
          <p className="whitespace-pre-wrap">{props.beat.direction}</p>
          <div className="mt-1 flex justify-end">
            <Button size="small" variant="ghost" onClick={() => props.startEditing('direction')} disabled={props.busy}>Edit direction</Button>
          </div>
        </>
      )}
    </div>
  );
}

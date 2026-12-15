'use client';

import { useMemo, useState } from 'react';
import Modal from '@/components/Modal';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Checkbox';
import { Input } from '@/components/Input';
import { Textarea } from '@/components/Textarea';
import { ConfirmPopover } from '@/components/ConfirmPopover';
import type { ArcDraft, ArcLedgerItem, ArcPlanBeat, ArcPlanContent } from '@/types';
import {
  ARC_LIMITS,
  arcCallsPerBeat,
  lockedBeatCount,
  toArcPlanContent,
  validateArcPlan,
} from '@/lib/storyArc';
import useTrialRemaining from './useTrialRemaining';

const WORDS_PER_SEGMENT = 600;

const newBeatId = () => `beat-${Date.now().toString(36)}${Math.floor(Math.random() * 1_000).toString(36)}`;

const stateSummary = (beat: ArcPlanBeat, ledger: ArcLedgerItem[]) => ledger
  .map((item) => {
    const value = beat.stateAfter.find((entry) => entry.ledgerId === item.id)?.value;
    return `${item.label || item.id} ${value || '?'}`;
  })
  .join(' · ');

export default function ArcPlanEditor(props: {
  open: boolean;
  draft: ArcDraft;
  busy: boolean;
  running: boolean;
  onSave: (plan: ArcPlanContent) => Promise<boolean>;
  onSetChecks: (checks: boolean) => Promise<boolean>;
  onRedraft: (note: string) => Promise<boolean>;
  onStart: () => void;
  onDiscard: () => Promise<boolean>;
  onClose: () => void;
}) {
  const stored = useMemo(() => toArcPlanContent(props.draft.plan), [props.draft.plan]);
  const storedKey = useMemo(() => JSON.stringify(stored), [stored]);
  const [plan, setPlan] = useState<ArcPlanContent>(stored);
  const [sourceKey, setSourceKey] = useState(storedKey);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const trialRemaining = useTrialRemaining(props.open);

  // A stored plan with different content (a save, redraft, replan or drift fix)
  // replaces local edits; other draft changes, such as the checks setting, keep them.
  if (sourceKey !== storedKey) {
    setSourceKey(storedKey);
    setPlan(stored);
  }

  const locked = lockedBeatCount(props.draft.plan);
  const readOnly = props.running || props.busy;
  const errors = useMemo(() => validateArcPlan(plan), [plan]);
  const dirty = JSON.stringify(plan) !== storedKey;
  // Locked beats waiting for a rewrite plus every unlocked (always pending) beat.
  const pendingBeats = props.draft.plan.beats.slice(0, locked)
    .filter((beat) => beat.status === 'pending' || beat.status === 'writing').length + plan.beats.length - locked;
  const { checks } = props.draft;
  const pendingCalls = pendingBeats * arcCallsPerBeat(checks);

  const updateBeat = (index: number, update: Partial<ArcPlanBeat>) => setPlan((previous) => ({
    ...previous,
    beats: previous.beats.map((beat, beatIndex) => beatIndex === index ? { ...beat, ...update } : beat),
  }));

  const updateBeatValue = (index: number, ledgerId: string, value: string) => {
    const beat = plan.beats[index];
    const others = beat.stateAfter.filter((entry) => entry.ledgerId !== ledgerId);
    updateBeat(index, { stateAfter: [...others, { ledgerId, value }] });
  };

  const moveBeat = (index: number, offset: -1 | 1) => setPlan((previous) => {
    const beats = [...previous.beats];
    const target = index + offset;
    if (target < locked || target >= beats.length) return previous;
    [beats[index], beats[target]] = [beats[target], beats[index]];
    return { ...previous, beats };
  });

  const insertBeatAfter = (index: number) => setPlan((previous) => {
    if (previous.beats.length >= ARC_LIMITS.beats) return previous;
    const source = previous.beats[index];
    const beat: ArcPlanBeat = {
      id: newBeatId(),
      title: 'New segment',
      purpose: '',
      direction: '',
      stateAfter: source ? source.stateAfter.map((entry) => ({ ...entry })) : [],
    };
    const beats = [...previous.beats];
    beats.splice(index + 1, 0, beat);
    setExpanded(beat.id);
    return { ...previous, beats };
  });

  const deleteBeat = (index: number) => setPlan((previous) => ({
    ...previous,
    beats: previous.beats.filter((_, beatIndex) => beatIndex !== index),
  }));

  const updateLedger = (index: number, update: Partial<ArcLedgerItem>) => setPlan((previous) => ({
    ...previous,
    ledger: previous.ledger.map((item, itemIndex) => itemIndex === index ? { ...item, ...update } : item),
  }));

  const save = async () => !dirty || props.onSave(plan);

  const startWriting = async () => {
    if (errors.length > 0) return;
    if (!await save()) return;
    props.onStart();
  };

  const canRedraft = locked === 0 && !readOnly;
  const words = plan.beats.length * WORDS_PER_SEGMENT;

  return (
    <Modal
      open={props.open}
      title={`Arc plan · ${props.draft.plan.title}`}
      width={980}
      centered={false}
      onCancel={props.onClose}
      cancelText="Close"
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>{plan.beats.length} segments (chosen by the planner) · about {words.toLocaleString()} words</span>
          <span>
            About {pendingCalls} more generation{pendingCalls === 1 ? '' : 's'}
            {checks
              ? pendingBeats > 0 && <> ({pendingBeats} segment{pendingBeats === 1 ? '' : 's'} + {pendingBeats} check{pendingBeats === 1 ? '' : 's'}, plus any automatic retries)</>
              : pendingBeats > 0 && <> ({pendingBeats * arcCallsPerBeat(true)} with checks)</>}
            {typeof trialRemaining === 'number' && <> · trial {trialRemaining} left</>}
          </span>
          {typeof trialRemaining === 'number' && pendingCalls > trialRemaining && (
            <span className="text-amber-500">This draft needs more generations than your trial has left.</span>
          )}
        </div>
        <Checkbox checked={checks} disabled={readOnly} onChange={(event) => void props.onSetChecks(event.target.checked)}>
          <span className="text-xs">Continuity check after each segment (+1 generation per segment)</span>
        </Checkbox>

        {props.draft.plan.plannerNote && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">{props.draft.plan.plannerNote}</p>
        )}
        {props.running && <p className="text-xs text-muted-foreground">Pause writing to edit the plan.</p>}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Destination</span>
            <Input value={plan.destination} disabled={readOnly}
              onChange={(event) => setPlan((previous) => ({ ...previous, destination: event.target.value }))} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Stop at</span>
            <Input value={plan.stopAt} disabled={readOnly}
              onChange={(event) => setPlan((previous) => ({ ...previous, stopAt: event.target.value }))} />
          </label>
        </div>

        <section className="rounded-md border border-border p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ledger</h3>
            {errors.length === 0 && <span className="text-xs text-green-500">✓ targets reached</span>}
          </div>
          {plan.ledger.length === 0 && <p className="text-xs text-muted-foreground">No tracked facts.</p>}
          <div className="space-y-2">
            {plan.ledger.map((item, index) => (
              <div key={item.id || index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                <Input aria-label={`Ledger ${item.id} label`} value={item.label} disabled={readOnly}
                  onChange={(event) => updateLedger(index, { label: event.target.value })} />
                <Input aria-label={`Ledger ${item.id} start`} value={item.start} disabled={readOnly || locked > 0}
                  onChange={(event) => updateLedger(index, { start: event.target.value })} />
                <span aria-hidden="true">→</span>
                <Input aria-label={`Ledger ${item.id} target`} value={item.target} disabled={readOnly}
                  onChange={(event) => updateLedger(index, { target: event.target.value })} />
              </div>
            ))}
          </div>
        </section>

        {errors.length > 0 && (
          <ul className="list-disc space-y-1 rounded-md border border-destructive/50 bg-destructive/10 py-2 pl-6 pr-3 text-xs text-destructive" role="alert">
            {errors.map((error) => <li key={error}>{error}</li>)}
          </ul>
        )}

        <ol className="space-y-2">
          {plan.beats.map((beat, index) => {
            const isLocked = index < locked;
            const isOpen = expanded === beat.id;
            const isLast = index === plan.beats.length - 1;
            return (
              <li key={beat.id} className={`rounded-md border p-3 ${isOpen ? 'border-primary/60' : 'border-border'}`}>
                <button type="button" className="flex w-full flex-wrap items-baseline justify-between gap-2 text-left"
                  onClick={() => setExpanded(isOpen ? null : beat.id)} aria-expanded={isOpen}>
                  <span>
                    <span className="font-semibold">{index + 1} · {beat.title || 'Untitled'}</span>
                    {beat.purpose && <span className="ml-2 text-xs text-muted-foreground">{beat.purpose}</span>}
                    {isLocked && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">written</span>}
                    {isLast && <span className="ml-2 rounded bg-destructive/20 px-1.5 py-0.5 text-[10px] uppercase text-destructive">■ stop</span>}
                  </span>
                  <span className="text-xs text-muted-foreground">{stateSummary(beat, plan.ledger)}</span>
                </button>
                {isOpen && (
                  <div className="mt-3 space-y-3">
                    {isLocked ? (
                      <>
                        <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-2 text-xs">{beat.direction}</p>
                        <p className="text-xs text-muted-foreground">This segment already has prose. Edit its direction on the draft card.</p>
                      </>
                    ) : (
                      <>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Input aria-label="Segment title" value={beat.title} disabled={readOnly}
                            onChange={(event) => updateBeat(index, { title: event.target.value })} />
                          <Input aria-label="Segment purpose" placeholder="Purpose" value={beat.purpose} disabled={readOnly}
                            onChange={(event) => updateBeat(index, { purpose: event.target.value })} />
                        </div>
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium text-muted-foreground">Direction (sent to the narrator as a Full outline)</span>
                          <Textarea value={beat.direction} disabled={readOnly} autoSize={{ minRows: 4, maxRows: 14 }}
                            onChange={(event) => updateBeat(index, { direction: event.target.value })} />
                        </label>
                        {plan.ledger.length > 0 && (
                          <div>
                            <span className="mb-1 block text-xs font-medium text-muted-foreground">State after</span>
                            <div className="grid gap-2 sm:grid-cols-3">
                              {plan.ledger.map((item) => (
                                <label key={item.id} className="block text-xs">
                                  <span className="mb-1 block">{item.label || item.id}</span>
                                  <Input value={beat.stateAfter.find((entry) => entry.ledgerId === item.id)?.value ?? ''} disabled={readOnly}
                                    onChange={(event) => updateBeatValue(index, item.id, event.target.value)} />
                                </label>
                              ))}
                            </div>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <Button size="small" variant="outline" disabled={readOnly || index <= locked} onClick={() => moveBeat(index, -1)} aria-label="Move segment up">↑</Button>
                          <Button size="small" variant="outline" disabled={readOnly || isLast} onClick={() => moveBeat(index, 1)} aria-label="Move segment down">↓</Button>
                          <Button size="small" variant="outline" disabled={readOnly || plan.beats.length >= ARC_LIMITS.beats} onClick={() => insertBeatAfter(index)}>＋ Insert after</Button>
                          <Button size="small" variant="outline" disabled={readOnly || plan.beats.length <= 1} onClick={() => deleteBeat(index)}>✕ Delete</Button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {locked === 0 && (
            <>
              <div className="min-w-60 flex-1">
                <Input placeholder="Note for redraft, e.g. “fewer ambushes, more desertion”" value={note} maxLength={ARC_LIMITS.note}
                  disabled={!canRedraft} onChange={(event) => setNote(event.target.value)} />
              </div>
              <Button variant="secondary" disabled={!canRedraft || !note.trim()}
                onClick={async () => { if (await props.onRedraft(note.trim())) setNote(''); }}>
                {props.busy ? 'Working...' : '↻ Redraft'}
              </Button>
            </>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <ConfirmPopover message="Discard this arc draft? The book is unchanged." confirmLabel="Discard" onConfirm={props.onDiscard}>
              <Button variant="ghost" disabled={readOnly}>Discard</Button>
            </ConfirmPopover>
            {dirty && <Button variant="outline" disabled={readOnly || errors.length > 0} onClick={() => void save()}>Save plan</Button>}
            {!props.running && (
              <Button disabled={readOnly || errors.length > 0 || pendingBeats === 0} onClick={() => void startWriting()}>
                {locked === 0 ? `Write draft (${plan.beats.length}) →` : `Continue writing (${pendingBeats}) →`}
              </Button>
            )}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Edits are validated locally (no AI call). Writing is blocked while a ledger value misses its target. Nothing reaches the book until you accept the draft.
        </p>
      </div>
    </Modal>
  );
}

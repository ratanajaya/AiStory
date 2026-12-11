'use client';

import { useState } from 'react';
import Modal from '@/components/Modal';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Checkbox';
import { Textarea } from '@/components/Textarea';
import { ARC_LIMITS } from '@/lib/storyArc';
import useTrialRemaining from './useTrialRemaining';

export default function ArcComposerModal(props: {
  open: boolean;
  busy: boolean;
  onSubmit: (prompt: string, checks: boolean) => Promise<boolean>;
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  // null until the user chooses: checks then default to off for trial-funded actors.
  const [checksChoice, setChecksChoice] = useState<boolean | null>(null);
  const trialRemaining = useTrialRemaining(props.open);
  const checks = checksChoice ?? trialRemaining === null;
  const trimmed = prompt.trim();
  const tooLong = trimmed.length > ARC_LIMITS.prompt;

  const submit = async () => {
    if (!trimmed || tooLong || props.busy) return;
    if (await props.onSubmit(trimmed, checks)) setPrompt('');
  };

  return (
    <Modal
      open={props.open}
      title="Write an arc"
      width={760}
      onCancel={props.busy ? undefined : props.onClose}
      cancelText="Cancel"
    >
      <p className="mb-4 text-sm text-muted-foreground">
        Describe where the story should go and where it should stop. The AI plans the segments in between
        (how many, what happens, who survives) and writes them as a draft. Nothing is added to the book until you accept.
      </p>
      <label className="mb-1 block text-sm font-medium" htmlFor="arc-prompt">What should happen?</label>
      <Textarea
        id="arc-prompt"
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        autoSize={{ minRows: 6, maxRows: 16 }}
        disabled={props.busy}
        placeholder="Robert gathers his 20 men and rides into the desert to hunt down Glanton. They fight off several ambushes. The journey takes a month, and only 5 remain when he finds Glanton. (End with Robert approaching Glanton.)"
      />
      <p className="mt-2 text-xs text-muted-foreground">
        Tips: “End with …” sets the stop point. “In about 5 segments” or “keep it short” sets the length. An arc has at most {ARC_LIMITS.beats} segments.
      </p>
      {tooLong && <p className="mt-1 text-xs text-destructive">The prompt is limited to {ARC_LIMITS.prompt} characters.</p>}
      <div className="mt-3">
        <Checkbox checked={checks} disabled={props.busy} onChange={(event) => setChecksChoice(event.target.checked)}>
          Continuity check after each segment
        </Checkbox>
        <p className="ml-6 text-xs text-muted-foreground">
          +1 generation per segment. A check compares the prose with its direction and the tracked facts, adjusts
          the segments still to come when the story drifts, and retries a segment once when it goes off track.
        </p>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Drafting the plan uses 1 generation. You will see the full estimate before any prose is written.
          {typeof trialRemaining === 'number' && <> Trial: {trialRemaining} left.</>}
        </p>
        <Button onClick={() => void submit()} disabled={!trimmed || tooLong || props.busy}>
          {props.busy ? 'Drafting the plan...' : 'Draft plan →'}
        </Button>
      </div>
    </Modal>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import TrialActionNotice from '@/app/_components/TrialActionNotice';
import { Button } from '@/components/Button';
import { useFetcher } from '@/components/FetcherProvider';
import Modal from '@/components/Modal';
import { Textarea } from '@/components/Textarea';
import type { GeneratedTemplate, TemplateGenerationRequest } from '@/lib/templateGeneration';
import type { LongTermMemoryContent } from '@/types';

const labels = {
  name: 'Name',
  storyBackground: 'Story Background',
  writingStyle: 'Writing Style',
  longTermMemory: 'Long-term Memory',
  starterOutline: 'Starter Outline',
} satisfies Record<keyof GeneratedTemplate, string>;
type Field = keyof GeneratedTemplate;
const fields = Object.keys(labels) as Field[];

interface TemplateGeneratorProps {
  current: Record<Field, string | undefined>;
  ensureSession: () => Promise<void>;
  onApply: (values: Partial<GeneratedTemplate>) => void;
}

function MemoryPreview({ memory }: { memory: LongTermMemoryContent }) {
  return (
    <div className="space-y-3">
      {Object.entries(memory.entries).map(([id, character]) => (
        <div key={id}>
          <h4 className="font-medium">{character.title}</h4>
          <dl>
            {Object.entries(character.attributes).map(([key, value]) => (
              <div key={key} className="flex flex-wrap gap-x-2">
                <dt className="capitalize text-muted-foreground">{key === 'speechStyle' ? 'Speech style' : key}</dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      <details>
        <summary className="cursor-pointer text-muted-foreground">View memory JSON</summary>
        <pre className="mt-2 whitespace-pre-wrap rounded bg-background p-3 text-xs">{JSON.stringify(memory, null, 2)}</pre>
      </details>
    </div>
  );
}

function TemplateDraftPreview({ draft, current, selected, onSelect }: {
  draft: GeneratedTemplate;
  current: TemplateGeneratorProps['current'];
  selected: Field[];
  onSelect: (fields: Field[]) => void;
}) {
  return (
    <>
      <p className="text-sm text-muted-foreground">Choose what to copy into your template. You can edit everything before creating it.</p>
      {fields.map(field => {
        const value = draft[field];
        if (value === undefined) return null;
        const checked = selected.includes(field);
        return (
          <section key={field} className="mt-4 border-t border-border pt-4">
            <label className="flex cursor-pointer flex-wrap items-center gap-2 font-semibold">
              <input type="checkbox" checked={checked} aria-label={labels[field]}
                onChange={() => onSelect(checked ? selected.filter(item => item !== field) : [...selected, field])} />
              {labels[field]}
              {current[field]?.trim() && checked && (
                <span className="text-xs font-normal text-warning">Replaces existing content</span>
              )}
            </label>
            <div className="mt-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
              {typeof value === 'string' ? <p className="whitespace-pre-wrap">{value}</p> : <MemoryPreview memory={value} />}
            </div>
          </section>
        );
      })}
    </>
  );
}

export default function TemplateGenerator({ current, ensureSession, onApply }: TemplateGeneratorProps) {
  const { fetcher } = useFetcher();
  const [idea, setIdea] = useState('');
  const [includeMemory, setIncludeMemory] = useState(false);
  const [includeStarterOutline, setIncludeStarterOutline] = useState(false);
  const [draft, setDraft] = useState<GeneratedTemplate | null>(null);
  const [selected, setSelected] = useState<Field[]>([]);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setGenerating(false);
    setDraft(null);
    setError('');
  }

  async function generate() {
    if (!idea.trim() || active.current) return;
    const input: TemplateGenerationRequest = { idea: idea.trim(), includeMemory, includeStarterOutline };
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setGenerating(true);
    try {
      await ensureSession();
      if (controller.signal.aborted) return;
      const result = await fetcher<GeneratedTemplate>('/api/ai/template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        signal: controller.signal,
        silent: true,
      });
      if (controller.signal.aborted) return;
      setSelected(fields.filter(field => result[field] !== undefined));
      setDraft(result);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not generate a template. Try again.');
    } finally {
      if (active.current === controller) {
        active.current = null;
        setGenerating(false);
      }
      window.dispatchEvent(new Event('aistory:usage'));
    }
  }

  function apply() {
    if (!draft || !selected.length) return;
    onApply(Object.fromEntries(selected.map(field => [field, draft[field]])));
    setDraft(null);
    setError('');
  }

  return (
    <details open className="mb-6 rounded-lg border border-border bg-card p-4">
      <summary className="cursor-pointer font-semibold">Generate from Idea</summary>
      <div className="mt-3 space-y-3">
        <label htmlFor="template-idea" className="block text-sm text-muted-foreground">
          A few words are enough. Preview a name, story background, and writing style before applying them.
        </label>
        <Textarea
          id="template-idea"
          aria-label="Story idea"
          placeholder="A retired assassin opens a bakery in a town where everyone has a secret."
          rows={3}
          value={idea}
          disabled={generating}
          onChange={event => setIdea(event.target.value)}
        />
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={includeMemory} onChange={event => setIncludeMemory(event.target.checked)} />
            Generate Long-term Memory
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={includeStarterOutline} onChange={event => setIncludeStarterOutline(event.target.checked)} />
            Generate Starter Outline
          </label>
        </div>
        <Button type="button" variant="secondary" disabled={!idea.trim() || generating} onClick={generate}>
          Generate Template
        </Button>
        <TrialActionNotice kind="text" />
        {error && !draft && <p role="alert" className="text-sm text-warning">{error}</p>}
      </div>
      <Modal
        open={generating || !!draft}
        title={generating ? 'Generating Template' : 'Preview Template'}
        onCancel={cancel}
        footer={generating ? undefined : (
          <div className="grid w-full grid-cols-2 gap-2 sm:flex">
            <Button type="button" variant="outline" className="sm:mr-auto" onClick={generate}>Regenerate</Button>
            <Button type="button" variant="outline" onClick={cancel}>Cancel</Button>
            <Button type="button" className="col-span-2" disabled={!selected.length} onClick={apply}>Apply Selected</Button>
          </div>
        )}
      >
        {error && <p role="alert" className="mb-3 text-sm text-warning">{error}</p>}
        {generating && <p role="status" className="py-6 text-center text-sm text-muted-foreground">Developing your story idea…</p>}
        {!generating && draft && (
          <TemplateDraftPreview draft={draft} current={current} selected={selected} onSelect={setSelected} />
        )}
      </Modal>
    </details>
  );
}

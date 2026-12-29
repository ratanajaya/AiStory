'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { BeforeSignInDetail } from '@/lib/guestSignInClient';
import { useAlert } from '@/components/AlertBox';
import { useRouter } from 'next/navigation';
import Cover from '@/app/_components/Cover';
import { PromptBuilderConfig, Template } from '@/types';
import { useFetcher } from '@/components/FetcherProvider';
import { Button } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { Input } from '@/components/Input';
import { PromptEditorSection } from '@/components/PromptEditorSection';
import { Textarea } from '@/components/Textarea';
import { TemplateSafeModel } from '@/types/extendedTypes';
import _constant from '@/utils/_constant';
import _util from '@/utils/_util';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { validateTemplateLongTermMemory } from '@/lib/templateMemory';
import TemplateGenerator from '@/app/templates/_components/TemplateGenerator';
import type { GeneratedTemplate } from '@/lib/templateGeneration';

interface TemplateFormProps {
  templateId?: string; // If provided, we're in edit mode
}

type SaveSection = 'template' | 'prompts' | 'all';
type Viewer = { kind: 'visitor' | 'guest' | 'user'; isAdmin: boolean };

const emptyTemplate: TemplateSafeModel = {
  templateId: null,
  name: '',
  promptBuilder: { ..._constant.emptyPromptBuilder },
  storyBackground: '',
  writingStyle: '',
  starterOutline: '',
  longTermMemory: null,
  imageUrl: null,
  isPublic: false,
};

export default function TemplateForm({ templateId }: TemplateFormProps) {
  const router = useRouter();
  const { showAlert } = useAlert();
  const [templateDirty, setTemplateDirty] = useState(false);
  const [promptsDirty, setPromptsDirty] = useState(false);
  const savedId = useRef(templateId);
  const { fetcher } = useFetcher();
  const isEditMode = Boolean(templateId);

  const [formData, setFormData] = useState<TemplateSafeModel>(emptyTemplate);
  const [memoryText, setMemoryText] = useState('');
  const memoryResult = useMemo(() => {
    if (_util.isNullOrWhitespace(memoryText)) return validateTemplateLongTermMemory(null);
    try {
      return validateTemplateLongTermMemory({
        ...(formData.longTermMemory ?? createEmptyLongTermMemoryState()),
        content: JSON.parse(memoryText),
      });
    } catch {
      return { ok: false as const, message: 'Long-term memory must contain valid JSON.' };
    }
  }, [memoryText, formData.longTermMemory]);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const isAdmin = viewer?.isAdmin === true;
  useEffect(() => {
    fetcher<Viewer>('/api/viewer', { silent: true }).then(setViewer).catch(() => {});
  }, [fetcher]);
  const [saving, setSaving] = useState<SaveSection | null>(null);
  const [lastSaved, setLastSaved] = useState<SaveSection | null>(null);
  const [fetchLoading, setFetchLoading] = useState(isEditMode);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function ensureGenerationSession() {
    const actor = viewer ?? await fetcher<Viewer>('/api/viewer', { silent: true });
    if (actor.kind === 'visitor') {
      await fetcher('/api/guest/session', { method: 'POST', silent: true });
      setViewer({ kind: 'guest', isAdmin: false });
    }
  }

  function applyGeneratedTemplate({ longTermMemory, ...fields }: Partial<GeneratedTemplate>) {
    setFormData(previous => ({ ...previous, ...fields }));
    if (longTermMemory) setMemoryText(JSON.stringify(longTermMemory, null, 2));
    setTemplateDirty(true);
  }

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    try {
      const uploadData = new FormData();
      uploadData.append('file', file);

      const res = await fetcher<{ imageUrl: string }>('/api/templates/upload', {
        method: 'POST',
        body: uploadData,
        errorMessage: 'Failed to upload image',
      });

      setTemplateDirty(true);
      setFormData((prev) => ({ ...prev, imageUrl: res.imageUrl }));
    } catch {
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveImage = () => {
    setTemplateDirty(true);
    setFormData((prev) => ({ ...prev, imageUrl: null }));
  };

  useEffect(() => {
    const fetchTemplate = async () => {
      try {
        setFetchLoading(true);
        const data = await fetcher<Template>(`/api/templates/${templateId}`, {
          errorMessage: 'Failed to fetch template',
        });
        setFormData({
          templateId: data.templateId,
          name: _util.toInputString(data.name),
          promptBuilder: _util.normalizePromptBuilderConfig(data.promptBuilder),
          storyBackground: _util.toInputString(data.storyBackground),
          writingStyle: _util.toInputString(data.writingStyle),
          starterOutline: _util.toInputString(data.starterOutline),
          longTermMemory: data.longTermMemory ?? null,
          imageUrl: data.imageUrl ?? null,
          isPublic: data.isPublic ?? false,
        });
        setMemoryText(data.longTermMemory ? JSON.stringify(data.longTermMemory.content, null, 2) : '');
      } catch {
      } finally {
        setFetchLoading(false);
      }
    };

    if (isEditMode && templateId) {
      fetchTemplate();
    }
  }, [isEditMode, templateId, fetcher]);

  const saveTemplate = useCallback(async (section: SaveSection) => {
    const body: Partial<TemplateSafeModel> = {};
    if (section !== 'template') body.promptBuilder = formData.promptBuilder;
    if (section !== 'prompts') {
      if (!memoryResult.ok) {
        showAlert(memoryResult.message, { type: 'error' });
        throw new Error(memoryResult.message);
      }
      body.name = formData.name;
      body.storyBackground = formData.storyBackground;
      body.writingStyle = formData.writingStyle;
      body.starterOutline = formData.starterOutline;
      body.longTermMemory = memoryResult.value;
      body.imageUrl = formData.imageUrl;
      if (isAdmin) body.isPublic = formData.isPublic === true;
    }
    setSaving(section);
    try {
      const id = savedId.current;
      const saved = await fetcher<Template>(id ? `/api/templates/${id}` : '/api/templates', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        errorMessage: section === 'prompts' ? 'Failed to save Prompt Builder' : 'Failed to save template',
      });
      savedId.current = saved.templateId ?? undefined;
      if (section !== 'prompts') setTemplateDirty(false);
      if (section !== 'template') setPromptsDirty(false);
    } finally { setSaving(null); }
  }, [fetcher, formData, isAdmin, memoryResult, showAlert]);

  useEffect(() => {
    const beforeSignIn = (event: Event) => {
      const handoff = event as CustomEvent<BeforeSignInDetail>;
      if (saving || uploading || fetchLoading) {
        handoff.preventDefault();
        showAlert('Wait for the current save or upload before signing in.', { type: 'info' });
        return;
      }
      if (!templateDirty && !promptsDirty) return;
      const section = !isEditMode || (templateDirty && promptsDirty) ? 'all' : templateDirty ? 'template' : 'prompts';
      if (section !== 'prompts' && (!formData.name.trim() || !formData.storyBackground.trim() || !formData.writingStyle.trim())) {
        handoff.preventDefault();
        showAlert('Complete the name, background, and writing style so your template can be saved before sign-in.', { type: 'info' });
        return;
      }
      if (section !== 'prompts' && !memoryResult.ok) {
        handoff.preventDefault();
        showAlert(memoryResult.message, { type: 'error' });
        return;
      }
      handoff.detail.pending.push(saveTemplate(section).then(() => { handoff.detail.returnTo = '/templates'; }));
    };
    window.addEventListener('aistory:before-signin', beforeSignIn);
    return () => window.removeEventListener('aistory:before-signin', beforeSignIn);
  }, [saving, uploading, fetchLoading, templateDirty, promptsDirty, isEditMode, formData, memoryResult, saveTemplate, showAlert]);

  const handleSave = async (section: SaveSection) => {
    if (saving || uploading) return;
    try {
      await saveTemplate(section);
      if ((section === 'template' && promptsDirty) || (section === 'prompts' && templateDirty)) {
        setLastSaved(section);
      } else {
        router.push('/templates');
      }
    } catch { /* Fetcher displays the error. */ }
  };

  const handleInputChange = (field: string, value: string) => {
    setTemplateDirty(true);
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handlePromptBuilderChange = (field: keyof PromptBuilderConfig, value: string) => {
    setPromptsDirty(true);
    setFormData((prev) => ({
      ...prev,
      promptBuilder: {
        ...prev.promptBuilder,
        [field]: value,
      },
    }));
  };

  if (fetchLoading) {
    return <div>Loading template...</div>;
  }

  if (isEditMode && !formData.templateId) {
    return <p role="alert">Unable to load this template. Refresh the page to try again.</p>;
  }

  const templateActions = (
    <div className="flex flex-wrap items-center gap-4">
      <Button type="submit" disabled={uploading} variant="primary">
        {saving === 'template' || saving === 'all' ? 'Saving...' : isEditMode ? 'Update Template' : 'Create Template'}
      </Button>
      <Button type="button" onClick={() => router.push('/templates')} variant="outline">
        Cancel
      </Button>
      {lastSaved === 'template' && !templateDirty && promptsDirty && (
        <p role="status" className="text-sm text-muted-foreground">Template updated. Prompt Builder still has unsaved changes.</p>
      )}
    </div>
  );

  return (
    <fieldset disabled={saving !== null} className="min-w-0">
      <h1 className="mb-7">{isEditMode ? 'Edit Template' : 'Create New Template'}</h1>

      <div className="studio-grid">
        <div className="min-w-0">
          {!isEditMode && (
            <TemplateGenerator
              current={{
                name: formData.name,
                storyBackground: formData.storyBackground,
                writingStyle: formData.writingStyle,
                longTermMemory: memoryText,
                starterOutline: formData.starterOutline,
              }}
              ensureSession={ensureGenerationSession}
              onApply={applyGeneratedTemplate}
            />
          )}

          <form onSubmit={(event) => {
            event.preventDefault();
            void handleSave(isEditMode ? 'template' : 'all');
          }} className="studio-panel space-y-5">
            <h2>Story details</h2>
            {isEditMode && (
              <FormField label="Template ID:" labelClassName="text-muted-foreground">
                <Input
                  type="text"
                  value={formData.templateId || ''}
                  disabled
                  className="bg-muted text-muted-foreground"
                />
              </FormField>
            )}

            <FormField label="Name:" htmlFor="template-name">
              <Input
                id="template-name"
                type="text"
                value={formData.name}
                onChange={(e) => handleInputChange('name', e.target.value)}
                required
              />
            </FormField>

            <FormField label="Story Background:" htmlFor="template-background">
              <Textarea
                id="template-background"
                value={formData.storyBackground}
                onChange={(e) => handleInputChange('storyBackground', e.target.value)}
                rows={6}
                required
              />
            </FormField>

            <FormField label="Writing Style:" htmlFor="template-style">
              <Textarea
                id="template-style"
                value={formData.writingStyle}
                onChange={(e) => handleInputChange('writingStyle', e.target.value)}
                rows={8}
                required
              />
            </FormField>

            <h2>Opening scene</h2>
            <FormField label="Starter Outline:">
              <Textarea
                aria-label="Starter Outline"
                value={_util.toInputString(formData.starterOutline)}
                onChange={(e) => handleInputChange('starterOutline', e.target.value)}
                rows={6}
                placeholder="Optional outline submitted automatically when starting a new book"
              />
              <p className="text-sm text-muted-foreground">The first narration is generated and saved automatically.</p>
            </FormField>

            <details className="advanced" open={memoryText.length > 0 || undefined}>
              <summary>Long-term memory</summary>
              <FormField label="Long-term memory:" htmlFor="template-long-term-memory" error={memoryResult.ok ? undefined : memoryResult.message}>
                <Textarea
                  id="template-long-term-memory"
                  value={memoryText}
                  onChange={(event) => { setTemplateDirty(true); setMemoryText(event.target.value); }}
                  aria-invalid={!memoryResult.ok}
                  aria-describedby={memoryResult.ok ? 'template-memory-help' : 'template-long-term-memory-error'}
                  rows={10}
                  className="font-mono"
                  placeholder={'{ "schemaVersion": 1, "entries": {} }'}
                />
                <p id="template-memory-help" className="text-sm text-muted-foreground">
                  Optional memory JSON, using the same format as the book memory editor. Leave blank for no memory.
                  Changes apply only to new books.
                </p>
              </FormField>
            </details>
            {isAdmin && (
              <FormField label="Public template:" htmlFor="template-public">
                <label className="flex items-center gap-2">
                  <input
                    id="template-public"
                    type="checkbox"
                    checked={formData.isPublic === true}
                    onChange={(event) => {
                      setTemplateDirty(true);
                      setFormData((previous) => ({ ...previous, isPublic: event.target.checked }));
                    }}
                  />
                  Make this template visible to everyone
                </label>
              </FormField>
            )}

            {isEditMode && templateActions}
            <details className="advanced">
              <summary className="cursor-pointer font-semibold text-secondary">
                Prompt Builder
                {isEditMode && promptsDirty && <span className="ml-2 text-sm font-normal text-muted-foreground">Unsaved changes</span>}
              </summary>
              <div className="mt-4">
                <PromptEditorSection
                  promptBuilderLegend={null}
                  promptBuilder={formData.promptBuilder}
                  onPromptBuilderChange={handlePromptBuilderChange}
                />
                {isEditMode && (
                  <div className="flex flex-wrap items-center gap-4">
                    <Button type="button" disabled={uploading} onClick={() => handleSave('prompts')}>
                      {saving === 'prompts' ? 'Saving...' : 'Update Prompt Builder'}
                    </Button>
                    {lastSaved === 'prompts' && !promptsDirty && templateDirty && (
                      <p role="status" className="text-sm text-muted-foreground">Prompt Builder updated. Template details still have unsaved changes.</p>
                    )}
                  </div>
                )}
              </div>
            </details>
            {!isEditMode && templateActions}
          </form>
        </div>
        <aside className="studio-panel cover-panel">
          <FormField label="Cover image" htmlFor="template-image">
            <div className="space-y-3">
              <div className="live-cover">
                <Cover name={formData.name} url={formData.imageUrl} sizes="(max-width: 759px) 250px, 300px" />
                <strong><span>{formData.name.trim() || 'Your story'}</span></strong>
              </div>
              <div>
                <input
                  id="template-image"
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleImageUpload}
                  disabled={uploading}
                  className="w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-sm file:font-medium file:bg-primary file:text-primary-foreground hover:file:opacity-80 file:cursor-pointer"
                />
                {uploading && <span className="text-sm text-muted-foreground ml-2">Uploading...</span>}
              </div>
              {formData.imageUrl && <button type="button" onClick={handleRemoveImage}
                className="text-sm text-destructive hover:underline">Remove image</button>}
            </div>
          </FormField>
        </aside>
      </div>
    </fieldset>
  );
}

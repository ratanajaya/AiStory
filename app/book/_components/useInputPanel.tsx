import { useFetcher } from '@/components/FetcherProvider';
import { Button } from "@/components/Button";
import { Tooltip } from '@/components/Tooltip';
import { useCallback, useEffect, useRef, useState } from "react";
import Link from 'next/link';
import { Panel } from "react-resizable-panels";
import { NarrationMode } from "@/types";
import { narrationModeIds, narrationModes } from '@/lib/narrationModes';
import { BookUIModel } from "@/types/extendedTypes";
import _util from "@/utils/_util";
import { SegmentDirectionEditor, type SegmentDirectionEditorHandle } from './SegmentDirectionEditor';
import { useSegmentAutocomplete } from './useSegmentAutocomplete';

export default function useInputPanel(props:{
  ready: boolean;
  disabled?: boolean;
  modeDisabled?: boolean;
  inputTag: string;
  book: BookUIModel;
}){
  const { fetcher } = useFetcher();
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftSave = useRef<Promise<unknown>>(Promise.resolve());
  const pendingDraft = useRef<{ bookId: string; value: string } | null>(null);
  const inputRef = useRef<SegmentDirectionEditorHandle>(null);
  const [modeSelection, setModeSelection] = useState<{ bookId: string; mode: NarrationMode }>({ bookId: props.book.bookId, mode: 'outline' });
  if (modeSelection.bookId !== props.book.bookId) {
    setModeSelection({ bookId: props.book.bookId, mode: 'outline' });
  }
  const mode = modeSelection.bookId === props.book.bookId ? modeSelection.mode : 'outline';

  const flushPendingDraft = useCallback(async () => {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = null;
    const draft = pendingDraft.current;
    pendingDraft.current = null;
    if (draft) {
      draftSave.current = draftSave.current.catch(() => {}).then(() => fetcher(`/api/books/${draft.bookId}/draft`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftOutline: draft.value }), silent: true,
      }));
    }
    await draftSave.current;
  }, [fetcher]);
  const flushDraft = useCallback(async () => {
    // Finish a queued save for the previous book before capturing this editor.
    if (pendingDraft.current && pendingDraft.current.bookId !== props.book.bookId) await flushPendingDraft();
    if (props.ready && props.book.bookId && inputRef.current) {
      pendingDraft.current = { bookId: props.book.bookId, value: _util.toInputString(inputRef.current.getContent()) };
    }
    await flushPendingDraft();
  }, [flushPendingDraft, props.ready, props.book.bookId]);
  useEffect(() => () => { void flushPendingDraft().catch(() => {}); }, [props.book.bookId, flushPendingDraft]);
  const scheduleDraftSave = (value: string) => {
    pendingDraft.current = { bookId: props.book.bookId, value: _util.toInputString(value) };
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => { void flushPendingDraft().catch(() => {}); }, 500);
  };
  const autocomplete = useSegmentAutocomplete({
    bookId: props.book.bookId,
    mode,
    ready: props.ready,
    disabled: Boolean(props.disabled || props.modeDisabled),
  });

  // Function to get current values from refs
  const getUserInput = () => ({
    input1: _util.toInputString(inputRef.current?.getContent()),
    narrationMode: mode,
  });

  const element = (
    <Panel defaultSize={18} minSize={5} order={3}>
      <div className='flex h-full min-w-0 flex-col gap-1'>
        <div className="flex shrink-0 items-center gap-2">
          <div role="group" aria-label="Writing mode" className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
            {narrationModeIds.map(value => (
              <Tooltip key={value} content={narrationModes[value].description} triggerClassName='inline-flex shrink-0'>
                <Button
                  type='button'
                  size='small'
                  variant={mode === value ? 'primary' : 'outline'}
                  aria-pressed={mode === value}
                  className='whitespace-nowrap'
                  disabled={!props.ready || props.disabled || props.modeDisabled}
                  onClick={() => setModeSelection({ bookId: props.book.bookId, mode: value })}
                >{narrationModes[value].label}</Button>
              </Tooltip>
            ))}
          </div>
        </div>
        <SegmentDirectionEditor
          key={props.book.bookId}
          ref={inputRef}
          initialValue={_util.toInputString(props.book.draftOutline)}
          ready={props.ready}
          disabled={Boolean(props.disabled)}
          autocompleteEnabled={autocomplete.enabled}
          scope={autocomplete.scope}
          placeholder={mode === 'outline' ? `${props.inputTag} ${narrationModes[mode].placeholder}` : narrationModes[mode].placeholder}
          onChange={scheduleDraftSave}
          fetchCompletion={autocomplete.fetchCompletion}
        />
        {autocomplete.needsKey && (
          <div className="shrink-0 text-xs text-muted-foreground">
            Autocomplete needs a provider key.{' '}
            {autocomplete.isAdmin
              ? <Link className="text-primary underline" href="/setting#api-keys">Configure API keys</Link>
              : <button type="button" className="text-primary underline" onClick={() => window.dispatchEvent(new Event('aistory:keys'))}>Add your API key</button>}
          </div>
        )}
      </div>
    </Panel>
  );

  return { element, getUserInput, flushDraft };
}

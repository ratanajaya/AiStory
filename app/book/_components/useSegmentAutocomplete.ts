import { useCallback, useEffect, useRef, useState } from 'react';
import { useFetcher } from '@/components/FetcherProvider';
import { useAlert } from '@/components/AlertBox';
import type { AutocompleteRequest, AutocompleteResponse } from '@/lib/autocomplete';
import type { AutocompleteAvailability, NarrationMode } from '@/types';

type Viewer = { isAdmin: boolean; autocomplete?: AutocompleteAvailability };

export function useSegmentAutocomplete({ bookId, mode, ready, disabled }: {
  bookId: string;
  mode: NarrationMode;
  ready: boolean;
  disabled: boolean;
}) {
  const { fetcher } = useFetcher();
  const { showAlert } = useAlert();
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [revision, setRevision] = useState(0);
  const lastError = useRef<number | null>(null);
  const model = viewer?.autocomplete?.model;
  const available = Boolean(viewer?.autocomplete?.available);

  useEffect(() => {
    if (!ready || !bookId) return;
    let request: AbortController | undefined;
    const refresh = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void fetcher<Viewer>('/api/viewer', { silent: true, cache: 'no-store', signal: controller.signal })
        .then(value => { if (!controller.signal.aborted) setViewer(value); })
        .catch(() => { if (!controller.signal.aborted) setViewer(null); });
    };
    const settingsChanged = () => {
      setViewer(null);
      setRevision(value => value + 1);
      refresh();
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('aistory:actor', settingsChanged);
    window.addEventListener('aistory:settings', settingsChanged);
    return () => {
      request?.abort();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('aistory:actor', settingsChanged);
      window.removeEventListener('aistory:settings', settingsChanged);
    };
  }, [bookId, ready, fetcher]);

  const fetchCompletion = useCallback(async (before: string, after: string, signal: AbortSignal) => {
    const payload: AutocompleteRequest = { bookId, before, after };
    try {
      const result = await fetcher<AutocompleteResponse>('/api/ai/autocomplete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal, silent: true,
      });
      return result?.suffix ?? '';
    } catch (error) {
      if (!signal.aborted && (error as { statusCode?: number }).statusCode !== 499) {
        const now = Date.now();
        if (lastError.current === null || now - lastError.current >= 60_000) {
          lastError.current = now;
          showAlert(`Autocomplete failed: ${error instanceof Error ? error.message : 'Please try again.'}`, { type: 'error' });
        }
      }
      return '';
    }
  }, [bookId, fetcher, showAlert]);

  return {
    enabled: ready && !disabled && available && Boolean(model),
    scope: JSON.stringify([bookId, mode, ready, disabled, available, model?.service, model?.model, revision]),
    needsKey: Boolean(model && !available),
    isAdmin: Boolean(viewer?.isAdmin),
    fetchCompletion,
  };
}

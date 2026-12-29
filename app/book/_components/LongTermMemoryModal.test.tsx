/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LongTermMemoryModal from './LongTermMemoryModal';
import type { LongTermMemoryState } from '@/types';

const fetcher = vi.fn();
vi.mock('@/components/FetcherProvider', () => ({
  useFetcher: () => ({ fetcher }),
}));

const memory: LongTermMemoryState = {
  content: {
    schemaVersion: 1,
    entries: {
      clue: { category: 'continuity', title: 'Clue', attributes: { status: 'open' } },
    },
  },
  revision: 3,
  checkpoint: { throughSegmentId: 'a1', fingerprint: 'hash-1' },
  updatedAt: '2026-08-18T00:00:00.000Z',
};

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
  vi.restoreAllMocks();
});

beforeEach(() => fetcher.mockReset());

describe('LongTermMemoryModal', () => {
  it('validates and formats manual JSON before saving', async () => {
    render(
      <LongTermMemoryModal open bookId="book-1" memory={memory} onClose={vi.fn()} onMemoryChange={vi.fn()} />
    );

    const editor = await screen.findByLabelText('Long-term memory JSON');
    fireEvent.change(editor, { target: { value: '{bad json' } });
    expect(screen.getByRole('button', { name: 'Save memory' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/Expected property name/)).not.toBeNull();
  });

  it('shows removals, validates edited patches, and rejects without persistence', async () => {
    const user = userEvent.setup();
    fetcher.mockResolvedValue({
      baseRevision: 3,
      operations: [{ op: 'remove', path: '/entries/clue' }],
      source: {
        mode: 'incremental',
        previousThroughSegmentId: 'a1',
        throughSegmentId: 'a2',
        fingerprint: 'hash-2',
      },
    });
    render(
      <LongTermMemoryModal open bookId="book-1" memory={memory} onClose={vi.fn()} onMemoryChange={vi.fn()} />
    );

    await user.click(await screen.findByRole('button', { name: 'Update from new content' }));
    expect(await screen.findByText('remove')).not.toBeNull();
    expect(screen.getByText('/entries/clue')).not.toBeNull();

    const patchEditor = screen.getByLabelText('Long-term memory JSON Patch');
    fireEvent.change(patchEditor, { target: { value: '[{"op":"remove","path":"/schemaVersion"}]' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Accept proposal' })).toHaveProperty('disabled', true));

    await user.click(screen.getByRole('button', { name: 'Reject proposal' }));
    expect(await screen.findByText('Proposal rejected; memory was not changed.')).not.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('protects unsaved JSON and saves only the reviewed prompt patch', async () => {
    const user = userEvent.setup();
    const onMemoryChange = vi.fn();
    const updated = { ...memory, revision: 4, content: { ...memory.content, entries: {} } };
    const source = { mode: 'prompt', contextFingerprint: null };
    fetcher.mockResolvedValueOnce({
      baseRevision: 3, source,
      operations: [{ op: 'replace', path: '/entries/clue/attributes/status', value: 'closed' }],
    }).mockResolvedValueOnce(updated);
    render(<LongTermMemoryModal open bookId="book-1" memory={memory} onClose={vi.fn()} onMemoryChange={onMemoryChange} />);
    await user.click(await screen.findByRole('button', { name: 'Edit with AI' }));
    const generate = screen.getByRole('button', { name: 'Generate proposal' });
    expect(generate).toHaveProperty('disabled', true);
    const editor = screen.getByLabelText('Long-term memory JSON');
    fireEvent.change(editor, { target: { value: JSON.stringify(updated.content) } });
    await user.type(screen.getByLabelText('Memory edit prompt'), 'Close the clue');
    expect(generate).toHaveProperty('disabled', true);
    fireEvent.change(editor, { target: { value: JSON.stringify(memory.content) } });
    await user.click(generate);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      mode: 'prompt', prompt: 'Close the clue', includeStoryContext: false, baseRevision: 3,
    });
    expect(await screen.findByText('"closed"')).toBeTruthy();
    expect(onMemoryChange).not.toHaveBeenCalled();
    const operations = [{ op: 'remove', path: '/entries/clue' }];
    fireEvent.change(screen.getByLabelText('Long-term memory JSON Patch'), { target: { value: JSON.stringify(operations) } });
    await user.click(screen.getByRole('button', { name: 'Accept proposal' }));
    expect(fetcher.mock.calls[1][1].method).toBe('PATCH');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ baseRevision: 3, source, operations });
    expect(onMemoryChange).toHaveBeenCalledWith(updated);
    await user.click(screen.getByRole('button', { name: 'Edit with AI' }));
    expect(screen.getByLabelText('Memory edit prompt')).toHaveProperty('value', '');
  });

  it('retains the prompt and story choice after failure and rejection, then clears them on close', async () => {
    const user = userEvent.setup();
    const props = { bookId: 'book-1', memory, onClose: vi.fn(), onMemoryChange: vi.fn() };
    const { rerender } = render(<LongTermMemoryModal open {...props} />);
    fetcher.mockRejectedValueOnce(new Error('Trial exhausted')).mockResolvedValueOnce({
      baseRevision: 3, operations: [], source: { mode: 'prompt', contextFingerprint: 'a'.repeat(64) },
    });
    await user.click(await screen.findByRole('button', { name: 'Edit with AI' }));
    await user.type(screen.getByLabelText('Memory edit prompt'), 'Check orc details');
    await user.click(screen.getByLabelText('Include story context'));
    await user.click(screen.getByRole('button', { name: 'Generate proposal' }));
    expect(await screen.findByText(/Trial exhausted/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Generate proposal' }));
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ prompt: 'Check orc details', includeStoryContext: true });
    expect(await screen.findByText(/No memory values changed/)).toBeTruthy();
    expect(screen.queryByText(/advance the processed/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Accept proposal' })).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('button', { name: 'Reject proposal' }));
    expect(screen.getByLabelText('Memory edit prompt')).toHaveProperty('value', 'Check orc details');
    expect(screen.getByLabelText('Include story context')).toHaveProperty('checked', true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    rerender(<LongTermMemoryModal open={false} {...props} />);
    rerender(<LongTermMemoryModal open {...props} />);
    await user.click(await screen.findByRole('button', { name: 'Edit with AI' }));
    expect(screen.getByLabelText('Memory edit prompt')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Include story context')).toHaveProperty('checked', false);
  });
});

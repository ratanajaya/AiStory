/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SegmentCandidateDisplay from './SegmentCandidateDisplay';

afterEach(cleanup);

describe('narration model labels', () => {
  it('prominently shows the selected candidate version model', async () => {
    const candidate = {
      id: 'candidate-1', userSegmentId: 'user-1', selectedContentIndex: 0, isLoading: false,
      versions: [
        { content: 'First', narrationModel: { service: 'together' as const, model: 'first-model' } },
        { content: 'Second', narrationModel: { service: 'refuseless' as const, model: 'second-model' } },
      ],
    };
    const onSelectContent = vi.fn();
    const props = {
      onSelectContent,
      onUpdateContent: vi.fn(), onTryAgain: vi.fn(), onEnhanceClick: vi.fn(),
      onAccept: vi.fn(), onReject: vi.fn(),
    };
    const { rerender } = render(<SegmentCandidateDisplay
      candidate={candidate}
      {...props}
    />);

    expect(screen.getByText('Narration model: Together AI · first-model')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Select candidate version 2' }));
    expect(onSelectContent).toHaveBeenCalledWith(1);
    rerender(<SegmentCandidateDisplay
      candidate={{ ...candidate, selectedContentIndex: 1 }}
      {...props}
    />);
    expect(screen.getByText('Narration model: Refuseless · second-model')).toBeTruthy();
  });
});

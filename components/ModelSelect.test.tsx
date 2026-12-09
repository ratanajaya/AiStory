/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ModelSelect } from '@/components/ModelSelect';

afterEach(cleanup);

it('groups identical model IDs by provider and returns both fields together', () => {
  const onChange = vi.fn();
  render(<ModelSelect label="Model" value={null} onChange={onChange} catalog={[
    { service: 'together', label: 'Together AI', models: [{ id: 'same-id', label: 'Together model' }], loading: false, error: null },
    { service: 'openAi', label: 'OpenAI', models: [{ id: 'same-id', label: 'OpenAI model' }], loading: false, error: null },
  ]} />);
  expect(screen.getAllByRole('group').map(group => group.getAttribute('label'))).toEqual(['Together AI', 'OpenAI']);
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Model' });
  expect(select.selectedOptions[0].textContent).toBe('Select a model');
  expect(select.selectedOptions[0].disabled).toBe(true);
  fireEvent.change(select, { target: { value: JSON.stringify(['openAi', 'same-id']) } });
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ service: 'openAi', model: 'same-id' });
});

it.each([true, false])('preserves a saved selection while its catalog is loading or failed (loading: %s)', loading => {
  const onChange = vi.fn();
  render(<ModelSelect label="Model" value={{ service: 'together', model: 'saved' }} onChange={onChange} catalog={[
    { service: 'together', label: 'Together AI', models: [], loading, error: loading ? null : 'Unavailable' },
    { service: 'openAi', label: 'OpenAI', models: [{ id: 'available', label: 'available' }], loading: false, error: null },
  ]} />);
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Model' });
  expect(select.selectedOptions[0].textContent).toBe(loading ? 'saved' : 'saved (unavailable)');
  expect(screen.getByText(loading ? 'Loading Together AI models.' : 'Could not load Together AI models.')).toBeTruthy();
  expect(select.disabled).toBe(false);
  fireEvent.change(select, { target: { value: JSON.stringify(['openAi', 'available']) } });
  expect(onChange).toHaveBeenCalledWith({ service: 'openAi', model: 'available' });
});

it('keeps an unsupported saved provider visible so it can be replaced', () => {
  render(<ModelSelect label="Model" value={{ service: 'retired', model: 'saved' }} onChange={vi.fn()} catalog={[]} />);
  expect(screen.getByRole('group').getAttribute('label')).toBe('retired (unsupported)');
  expect(screen.getByRole<HTMLSelectElement>('combobox').selectedOptions[0].textContent).toBe('saved (unavailable)');
});

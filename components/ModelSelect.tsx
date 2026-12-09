'use client';

import { useId } from 'react';
import { FormField } from '@/components/FormField';
import { Select } from '@/components/Select';
import type { AiModelOption } from '@/types';

export interface ModelSelection {
  service: string;
  model: string;
}

export interface ModelCatalogGroup {
  service: string;
  label: string;
  models: Pick<AiModelOption, 'id' | 'label'>[];
  loading: boolean;
  error: string | null;
}

export interface ModelSelectProps {
  label: string;
  value: ModelSelection | null;
  onChange: (value: ModelSelection) => void;
  catalog: ModelCatalogGroup[];
  disabled?: boolean;
  options?: { value: string; label: string }[];
  selectedOption?: string;
  onOptionChange?: (value: string) => void;
}

export function modelOptionValue(model: ModelSelection) {
  return JSON.stringify([model.service, model.model]);
}

export function ModelSelect({ label, value, onChange, catalog, disabled, options = [], selectedOption = '', onOptionChange }: ModelSelectProps) {
  const id = useId();
  const models = new Map<string, ModelSelection>();
  const groups = catalog.map(entry => {
    const entries: { value: string; label: string; disabled?: boolean }[] = entry.models.map(model => {
      const selection = { service: entry.service, model: model.id };
      const key = modelOptionValue(selection);
      models.set(key, selection);
      return { value: key, label: model.label === model.id ? model.id : `${model.label} (${model.id})` };
    });
    if (value?.service === entry.service && value.model && !models.has(modelOptionValue(value))) {
      entries.unshift({ value: modelOptionValue(value), label: `${value.model}${entry.loading ? '' : ' (unavailable)'}`, disabled: true });
    }
    return { label: entry.label, options: entries };
  }).filter(group => group.options.length > 0);
  if (value?.model && !catalog.some(entry => entry.service === value.service)) {
    groups.unshift({ label: `${value.service} (unsupported)`, options: [{ value: modelOptionValue(value), label: `${value.model} (unavailable)` }] });
  }
  const status = catalog.map(entry => entry.loading
    ? `Loading ${entry.label} models.`
    : entry.error ? `Could not load ${entry.label} models.` : '').filter(Boolean).join(' ');

  return <FormField label={label} htmlFor={id}>
    <Select
      id={id}
      value={value?.model ? modelOptionValue(value) : selectedOption}
      options={options.length ? options : [{ value: '', label: 'Select a model', disabled: true }]}
      groups={groups}
      disabled={disabled}
      aria-describedby={status ? `${id}-status` : undefined}
      onChange={event => {
        const model = models.get(event.target.value);
        if (model) onChange(model);
        else if (options.some(option => option.value === event.target.value)) onOptionChange?.(event.target.value);
      }}
    />
    {status && <p id={`${id}-status`} className="mt-1 text-xs text-muted-foreground">{status}</p>}
  </FormField>;
}

'use client';

import { LlmModelSelect } from '@/components/LlmModelSelect';
import type { ApiKeyConfig, AutocompletePreference } from '@/types';

export interface AutocompleteModelSelectProps {
  value: AutocompletePreference | undefined;
  onChange: (value: AutocompletePreference) => void;
  modelKeys: ApiKeyConfig;
  inherit?: boolean;
  disabled?: boolean;
  scope?: 'defaults';
}

export function AutocompleteModelSelect({ value, onChange, modelKeys, inherit, disabled, scope }: AutocompleteModelSelectProps) {
  return <LlmModelSelect
    label="Autocomplete model"
    value={value?.model ?? null}
    onChange={model => onChange({ model })}
    modelKeys={modelKeys}
    scope={scope}
    disabled={disabled}
    options={[
      ...(inherit ? [{ value: 'inherit', label: 'Use admin default' }] : []),
      { value: 'off', label: 'Off' },
    ]}
    selectedOption={inherit && value == null ? 'inherit' : 'off'}
    onOptionChange={option => onChange(option === 'inherit' ? null : { model: null })}
  />;
}

'use client';

import { useAiModelCatalog } from '@/components/AiModelCatalogProvider';
import { ModelSelect, type ModelSelectProps } from '@/components/ModelSelect';
import { isSupportedLlmService, supportedLlmServices } from '@/lib/llmSettings';
import type { ApiKeyConfig, LlmConfig } from '@/types';
import _constant from '@/utils/_constant';

interface Props extends Omit<ModelSelectProps, 'catalog' | 'onChange'> {
  modelKeys: ApiKeyConfig;
  scope?: 'defaults';
  onChange: (value: LlmConfig) => void;
}

export function LlmModelSelect({ modelKeys, scope, onChange, ...props }: Props) {
  const { getEntry } = useAiModelCatalog();
  const catalog = supportedLlmServices.map(service => ({
    service,
    label: _constant.llmServices[service].label,
    ...getEntry(service, modelKeys[service], scope),
  }));
  return <ModelSelect {...props} catalog={catalog} onChange={value => {
    if (isSupportedLlmService(value.service)) onChange({ service: value.service, model: value.model });
  }} />;
}

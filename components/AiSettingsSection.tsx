'use client';

import { useId } from 'react';
import { FormField } from '@/components/FormField';
import { Input } from '@/components/Input';
import { LlmModelSelect } from '@/components/LlmModelSelect';
import { AutocompleteModelSelect, type AutocompleteModelSelectProps } from '@/components/AutocompleteModelSelect';
import { ApiKeyConfig, LLMService, LlmConfig } from '@/types';
import { supportedLlmServices } from '@/lib/llmSettings';
import _constant from '@/utils/_constant';
import _util from '@/utils/_util';

interface AiSettingsSectionProps {
  selectedService: string;
  selectedModel: string;
  apiKey: Partial<ApiKeyConfig>;
  onModelChange: (model: LlmConfig) => void;
  onApiKeyChange: (key: keyof ApiKeyConfig, value: string) => void;
  onApiKeyBlur: (service: LLMService, value: string) => void;
  keysDisabled?: boolean;
  llmError?: string | null;
  variant?: 'page' | 'sidebar';
  llmTitle?: string;
  apiKeyTitle?: string;
  autocomplete: AutocompleteModelSelectProps;
}

function PageSection({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    <fieldset id={id} className="mb-4 p-4 border border-border rounded bg-card/50">
      <legend className="font-semibold text-secondary px-2">{title}</legend>
      {children}
    </fieldset>
  );
}

function SidebarSection({
  title,
  children,
  titleClassName = 'font-semibold text-secondary text-sm',
}: {
  title: string;
  children: React.ReactNode;
  titleClassName?: string;
}) {
  return (
    <div>
      <h3 className={titleClassName}>{title}</h3>
      {children}
    </div>
  );
}

export function AiSettingsSection({
  selectedService,
  selectedModel,
  apiKey,
  onModelChange,
  onApiKeyChange,
  onApiKeyBlur,
  keysDisabled = false,
  llmError = null,
  variant = 'page',
  llmTitle = 'LLM Configuration',
  apiKeyTitle = 'API Keys',
  autocomplete,
}: AiSettingsSectionProps) {
  const id = useId();
  const isPage = variant === 'page';
  const llmFields = (
    <>
      <LlmModelSelect
        label="Model"
        value={{ service: selectedService, model: selectedModel }}
        onChange={onModelChange}
        modelKeys={autocomplete.modelKeys}
        scope={autocomplete.scope}
        disabled={keysDisabled}
      />
      {llmError && <div className="text-sm text-red-500 -mt-2">{llmError}</div>}
    </>
  );

  const apiKeyFields = supportedLlmServices.map(service => {
    const label = _constant.llmServices[service].label;
    const keyId = `${id}-${service}`;
    return (
      <FormField key={service} label={label} htmlFor={keyId}>
        <Input
          id={keyId}
          name={service}
          type="password"
          autoComplete="off"
          disabled={keysDisabled}
          value={_util.toInputString(apiKey[service])}
          onChange={(e) => onApiKeyChange(service, e.target.value)}
          onBlur={(e) => onApiKeyBlur(service, e.currentTarget.value)}
          placeholder={`${label} API key`}
        />
      </FormField>
    );
  });

  if (isPage) {
    return (
      <>
        <PageSection title={llmTitle}>{llmFields}</PageSection>
        <AutocompleteModelSelect {...autocomplete} />
        <PageSection title={apiKeyTitle} id="api-keys">{apiKeyFields}</PageSection>
      </>
    );
  }

  return (
    <>
      <SidebarSection title={llmTitle}>{llmFields}</SidebarSection>
      <AutocompleteModelSelect {...autocomplete} />
      <SidebarSection title={apiKeyTitle} titleClassName="font-semibold text-secondary text-sm pt-2">
        {apiKeyFields}
      </SidebarSection>
    </>
  );
}

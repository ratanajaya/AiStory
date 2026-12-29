import { ApiKeyConfig, GenerationProfileConfig, LlmConfig, PromptBuilderConfig } from '@/types';

const emptyPromptBuilder: PromptBuilderConfig = {
  narration1: '',
  narration2: '',
  narrationSystem: '',
  narrationStartEndSystem: '',
  narrationStartEndRequest: '',
  narrationStartOnlySystem: '',
  narrationStartOnlyRequest: '',
  narrationEventsSystem: '',
  narrationEventsRequest: '',
  enhancer: '',
  enhancerSystem: '',
  segmentSummarizer: '',
  segmentSummarizerSystem: '',
  chapterSummarizer: '',
  chapterSummarizerSystem: '',
};

const emptyApiKey: ApiKeyConfig = {
  together: '',
  openAi: '',
  refuseless: '',
};

const defaultSelectedLlm: LlmConfig = {
  service: 'openAi',
  model: 'gpt-6-luna',
};

const defaultGenerationProfiles: GenerationProfileConfig = {
  default: { temperature: null, maxOutputTokens: 600, timeoutMs: 60_000, maxRetries: 1 },
  narration: { temperature: null, maxOutputTokens: 1_200, timeoutMs: 60_000, maxRetries: 1 },
  enhancer: { temperature: null, maxOutputTokens: 1_200, timeoutMs: 60_000, maxRetries: 1 },
  segmentSummarizer: { temperature: null, maxOutputTokens: 500, timeoutMs: 60_000, maxRetries: 1 },
  chapterSummarizer: { temperature: null, maxOutputTokens: 700, timeoutMs: 60_000, maxRetries: 1 },
  longTermMemory: { temperature: null, maxOutputTokens: 4_096, timeoutMs: 120_000, maxRetries: 1 },
  storyArc: { temperature: null, maxOutputTokens: 4_096, timeoutMs: 120_000, maxRetries: 1 },
  templateGenerator: { temperature: null, maxOutputTokens: 4_096, timeoutMs: 120_000, maxRetries: 1 },
};

const _constant = {
  newLine: '\n',
  newLine2: '\n\n',
  inputTag: 'OUTLINE:',
  emptyPromptBuilder,
  emptyApiKey,
  defaultSelectedLlm,
  defaultGenerationProfiles,

  llmServices: {
    together: {
      label: 'Together AI',
      provider: 'together',
      models: [],
    },
    openAi: {
      label: 'OpenAI',
      provider: 'openAi',
      models: [],
    },
    refuseless: {
      label: 'Refuseless',
      provider: 'refuseless',
      models: [],
    },
  },
}

export default _constant;

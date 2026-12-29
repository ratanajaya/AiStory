export type NarrationMode = 'outline' | 'startEnd' | 'startOnly' | 'events';

export interface StorySegment {
  id: string;
  day: number;
  role: string;
  content: string;
  excludeFromPrevStory?: boolean;
  toSummarize?: boolean;
  segmentSummaryId?: string;
  chapterId?: string;
  narrationModel?: LlmConfig;
  narrationMode?: NarrationMode;
}

export interface StorySegmentCandidateVersion {
  content: string;
  narrationModel: LlmConfig | null;
}

export interface StorySegmentCandidate {
  id: string;
  userSegmentId: string;
  replacesSegmentId?: string;
  versions: StorySegmentCandidateVersion[];
  selectedContentIndex: number;
  isLoading: boolean;
  narrationMode?: NarrationMode;
}

export interface SegmentSummary {
  id: string;
  content: string;
}

export interface Chapter {
  id: string;
  title: string;
  summary: string;
}

export type JsonValue = string | number | boolean | null | JsonValue[] | {
  [key: string]: JsonValue;
};

export interface LongTermMemoryEntry {
  category: string;
  title: string;
  attributes: Record<string, JsonValue>;
}

export interface LongTermMemoryContent {
  schemaVersion: 1;
  entries: Record<string, LongTermMemoryEntry>;
}

export interface LongTermMemoryCheckpoint {
  throughSegmentId: string | null;
  fingerprint: string | null;
}

export interface LongTermMemoryState {
  content: LongTermMemoryContent;
  revision: number;
  checkpoint: LongTermMemoryCheckpoint;
  updatedAt: string | null;
}

export type MemoryPatchOperation =
  | { op: 'add' | 'replace'; path: string; value: JsonValue }
  | { op: 'remove'; path: string };

export type MemoryScanMode = 'incremental' | 'full';
export type MemoryProposalMode = MemoryScanMode | 'prompt';

export interface MemoryScanSource {
  mode: MemoryScanMode;
  previousThroughSegmentId: string | null;
  throughSegmentId: string;
  fingerprint: string;
}

export type MemoryProposalSource = MemoryScanSource | {
  mode: 'prompt';
  contextFingerprint: string | null;
};

export interface LongTermMemoryProposal<Source extends MemoryProposalSource = MemoryProposalSource> {
  baseRevision: number;
  operations: MemoryPatchOperation[];
  source: Source;
}

export interface DebugLog {
  id: string;
  type: 'info' | 'error' | 'warning';
  content: string;
}

export interface PromptBuilderConfig {
  narration1: string | null;
  narration2: string | null;
  narrationSystem: string | null;
  narrationStartEndSystem?: string | null;
  narrationStartEndRequest?: string | null;
  narrationStartOnlySystem?: string | null;
  narrationStartOnlyRequest?: string | null;
  narrationEventsSystem?: string | null;
  narrationEventsRequest?: string | null;
  enhancer: string | null;
  enhancerSystem: string | null;
  segmentSummarizer: string | null;
  segmentSummarizerSystem: string | null;
  chapterSummarizer: string | null;
  chapterSummarizerSystem: string | null;
}

export interface ApiKeyConfig {
  together: string | null;
  openAi: string | null;
  refuseless: string | null;
}

export interface Template {
  templateId: string | null;
  name: string;
  promptBuilder: PromptBuilderConfig;
  storyBackground: string;
  writingStyle: string;
  starterOutline?: string;
  longTermMemory?: LongTermMemoryState | null;
  imageUrl: string | null;
  ownerEmail?: string;
  guestId?: string;
  expiresAt?: Date;
  isActive?: boolean;
  isPublic?: boolean;
}

export interface ArcLedgerItem {
  id: string;
  label: string;
  start: string;
  target: string;
}

export interface ArcLedgerValue {
  ledgerId: string;
  value: string;
}

// A beat as the planner (or the plan editor) describes it.
export interface ArcPlanBeat {
  id: string;
  title: string;
  purpose: string;
  direction: string;
  stateAfter: ArcLedgerValue[];
}

export type ArcBeatStatus = 'pending' | 'writing' | 'written' | 'stale';

export type ArcCheckVerdict = 'on_track' | 'drift' | 'off_track';

// The continuity checker's reading of one version's prose.
export interface ArcBeatCheck {
  verdict: ArcCheckVerdict;
  issues: string[];
  // Ledger values at the end of the prose, in ledger order.
  observedState: ArcLedgerValue[];
  // Drift only: whether the unwritten beats after this one were revised.
  adjusted: boolean;
}

export interface ArcBeatVersion {
  content: string;
  narrationModel: LlmConfig | null;
  // Set by the checkpoint route; cleared when the prose is edited.
  check?: ArcBeatCheck | null;
}

export interface ArcBeat extends ArcPlanBeat {
  status: ArcBeatStatus;
  versions: ArcBeatVersion[];
  selectedVersion: number;
  // Set while status is 'stale': the earlier beat whose prose changed.
  staleSinceBeatId?: string | null;
}

export interface ArcPlanContent<TBeat extends ArcPlanBeat = ArcPlanBeat> {
  title: string;
  destination: string;
  stopAt: string;
  ledger: ArcLedgerItem[];
  beats: TBeat[];
  plannerNote?: string;
}

export type ArcPlan = ArcPlanContent<ArcBeat>;

export type ArcDraftStatus = 'planned' | 'writing' | 'paused' | 'ready';

// A story arc that is still a draft. It lives beside storySegments and is
// removed when the user accepts (commits) or discards it.
export interface ArcDraft {
  id: string;
  revision: number;
  status: ArcDraftStatus;
  prompt: string;
  checks: boolean;
  anchorSegmentId: string | null;
  plan: ArcPlan;
  pausedReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Book {
  isActive?: boolean;
  bookId: string;
  name: string | null;
  templateId: string;
  draftOutline?: string;
  storySegments: StorySegment[];
  segmentSummaries: SegmentSummary[];
  chapters: Chapter[];
  longTermMemory: LongTermMemoryState;
  arcDraft?: ArcDraft | null;
  ownerEmail?: string;
  guestId?: string;
  expiresAt?: Date;
}

export interface DefaultValue {
  selectedTts?: TtsConfig | null;
  autocomplete?: AutocompletePreference;
  modelPayloads?: ModelPayloads;
  promptBuilder: PromptBuilderConfig;
  generationProfiles: GenerationProfileConfig;
  selectedLlm: LlmConfig;
  apiKey: ApiKeyConfig;
}

export type AiGenerationFeature =
  | 'default'
  | 'narration'
  | 'enhancer'
  | 'segmentSummarizer'
  | 'chapterSummarizer'
  | 'longTermMemory'
  | 'storyArc'
  | 'templateGenerator';

export interface GenerationProfile {
  temperature: number | null;
  maxOutputTokens: number;
  timeoutMs: number;
  maxRetries: number;
}

export type GenerationProfileConfig = Record<AiGenerationFeature, GenerationProfile>;

export type TtsService = 'together' | 'openAi';
export type LLMService = TtsService | 'refuseless';

export interface TtsConfig {
  service: TtsService;
  model: string;
  voice: string;
}
export interface TtsModelOption {
  id: string;
  label: string;
  voices: { id: string; label: string }[];
  defaultVoice: string;
}

export interface LlmConfig {
  service: LLMService;
  model: string;
}

export type ModelPayloadReasoning = 'openai-none' | 'openai-medium' | 'together-enabled' | 'together-max';

export interface ModelPayloadShape {
  allowTemperature: boolean;
  reasoning?: ModelPayloadReasoning;
}

export interface VerifiedModelPayload extends LlmConfig {
  shape: ModelPayloadShape;
}

export interface ModelPayloads {
  story?: VerifiedModelPayload;
  autocomplete?: VerifiedModelPayload;
}

// A null preference inherits the default. An explicit null model turns suggestions off.
export type AutocompletePreference = { model: LlmConfig | null } | null;

export interface AutocompleteAvailability {
  model: LlmConfig | null;
  available: boolean;
}

export interface AiModelOption {
  id: string;
  label: string;
  contextLength: number | null;
}

export interface User {
  selectedTts?: TtsConfig | null;
  autocomplete?: AutocompletePreference;
  modelPayloads?: ModelPayloads;
  email: string;
  isAdmin: boolean;
  registeredAt: Date;
  lastLoginAt: Date;
  selectedLlm: LlmConfig | null;
  apiKey: ApiKeyConfig;
  trialTextUsed?: number;
  trialAudioUsed?: number;
  trialAccount?: boolean;
}

export interface KeyValue {
  key: string;
  value: any;
}

export type JsonLogValue = JsonValue;

export interface AiApiLogContext {
  feature: string;
  bookId?: string;
  bookName?: string | null;
}

export interface AiApiLogAudioReference {
  cacheKey?: string;
  partIndex?: number;
  partCount?: number;
  segmentId: string;
  mimeType: string;
  byteSize: number;
  configId: string;
}

export interface AiApiLogEntry {
  id: string;
  createdAt: number;
  kind: 'llm' | 'tts';
  status: 'success' | 'error';
  feature: string;
  bookId?: string;
  bookName?: string | null;
  payload: JsonLogValue;
  response?: JsonLogValue;
  error?: JsonLogValue;
  httpStatus?: number;
  durationMs: number;
  audio?: AiApiLogAudioReference;
}

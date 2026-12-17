export type AiProviderId = "codex-cli" | "claude-code-cli" | "open-code-cli" | "hermes-cli" | "pi-cli" | "openai-compatible";

export type PromptAction = "pullRequestReview" | "reviewArbiter" | "taskCreation" | "sprintSummary";

export interface PromptSettings {
  action: PromptAction;
  instructions: string;
  instructionsHash: string;
  defaultInstructions: string;
  protectedRules: string;
  customized: boolean;
  includeFixExamples: boolean;
}
export type AiCliProviderId = Exclude<AiProviderId, "openai-compatible">;
export type AiProviderStatus = "loading" | "connected" | "not_configured" | "not_found" | "not_authenticated" | "unavailable";
export type AiReasoning = "minimal" | "low" | "medium" | "high" | "xhigh";

export interface AiExecutionSettings {
  timeoutSeconds: number;
  maxOutputTokens: number | null;
  outputTokensMode?: "unset" | "unlimited" | "limited";
}

export const DEFAULT_AI_EXECUTION: AiExecutionSettings = { timeoutSeconds: 900, maxOutputTokens: null, outputTokensMode: "unlimited" };

export interface AiSettingsProfile {
  provider: AiProviderId;
  providerInstanceId?: string | null;
  model: string;
  reasoning: AiReasoning;
  fastMode: boolean;
  execution?: AiExecutionSettings;
}

export type AiActivity = "taskCreation" | "pullRequestReview" | "tokenBurner" | "sprintSummary";
export type AiActionSettingsScope = "default" | AiActivity;

export interface ActionPromptDraft {
  instructions: string | null;
  includeFixExamples: boolean;
  arbiterInstructions?: string | null;
}

export interface ActionSettingsSaveResult {
  ai: AiSettingsPageData;
  prompt: PromptSettings | null;
  arbiterPrompt?: PromptSettings | null;
}

export interface AiSettingsSaveError {
  message: string;
  scope: "default" | AiActivity | "reviewArbiter" | null;
  field: "provider" | "model" | null;
}

export function isAiSettingsFieldError(value: unknown): value is AiSettingsSaveError & { scope: "default" | AiActivity | "reviewArbiter"; field: "provider" | "model" } {
  if (!value || typeof value !== "object") return false;
  const error = value as Partial<AiSettingsSaveError>;
  return typeof error.message === "string"
    && ["default", "taskCreation", "pullRequestReview", "reviewArbiter", "tokenBurner", "sprintSummary"].includes(error.scope ?? "")
    && (error.field === "provider" || error.field === "model");
}

export interface AiRetrySettings {
  default: number;
  actions: Record<AiActivity, number | null> & { reviewArbiter?: number | null };
}

export const DEFAULT_MAX_CONCURRENT_REQUESTS = 10;

export interface AiSettings {
  provider: AiProviderId | null;
  providerInstanceId?: string | null;
  voiceProviderInstanceId?: string | null;
  microphoneDeviceId?: string | null;
  model: string;
  reasoning: AiReasoning;
  fastMode: boolean;
  execution?: AiExecutionSettings;
  taskCreation?: AiSettingsProfile | null;
  pullRequestReview?: AiSettingsProfile | null;
  reviewArbiter?: AiSettingsProfile | null;
  reviewArbitration?: ReviewArbitrationSettings;
  tokenBurner?: AiSettingsProfile | null;
  sprintSummary?: AiSettingsProfile | null;
  retries: AiRetrySettings;
}

export interface ReviewArbitrationSettings {
  enabled: boolean;
  reviewCount: number;
}

export const DEFAULT_REVIEW_ARBITRATION: ReviewArbitrationSettings = { enabled: false, reviewCount: 3 };

export interface AiProvider {
  maxConcurrentRequests?: number;
  id: AiProviderId;
  instanceId?: string | null;
  name: string;
  status: AiProviderStatus;
  available: boolean;
  models: string[];
  executablePath?: string;
  version?: string;
  baseUrl?: string;
  allowInsecureTls?: boolean;
  message?: string;
}

export interface VoiceProvider { id: string; kind: "gpt-transcribe" | "openai-compatible"; name: string; baseUrl: string; model: string; hasApiKey: boolean; }

export interface AiSettingsPageData {
  settings: AiSettings;
  providers: AiProvider[];
  voiceProviders?: VoiceProvider[];
}

export function matchesSelectedAiProvider(settings: AiSettings, provider: AiProvider): boolean {
  return provider.id === settings.provider
    && (provider.id !== "openai-compatible"
      || (provider.instanceId ?? "legacy") === (settings.providerInstanceId ?? "legacy"));
}

export interface OpenAiCompatibleProviderSaveInput {
  id?: string;
  baseUrl: string;
  alias: string;
  token: string;
  allowInsecureTls?: boolean;
}
export type IntegrationKind = "jira" | "bitbucket" | "confluence";
export type IntegrationHealthStatus = "unknown" | "working" | "unavailable";

export interface IntegrationRedacted {
  id: string;
  kind: IntegrationKind;
  baseUrl: string;
  accountKey?: string;
  enabled: boolean;
  allowInsecureTls?: boolean;
  credentialRef?: string;
  accountDisplayName?: string;
  healthStatus?: IntegrationHealthStatus;
  healthError?: string;
  healthDetails?: string;
  healthCheckedAt?: string;
  capabilities: unknown;
  lastSuccessAt?: string;
}

export interface IntegrationHealth {
  status: IntegrationHealthStatus;
  message?: string;
  details?: string;
}

export interface IntegrationSaveInput {
  id?: string;
  kind: IntegrationKind;
  baseUrl: string;
  accountKey?: string;
  secret?: string;
  enabled?: boolean;
  allowInsecureTls?: boolean;
  allowUnavailable?: boolean;
}

export type IntegrationSaveResult =
  | { status: "saved"; integration: IntegrationRedacted }
  | { status: "requiresConfirmation"; health: IntegrationHealth };

export interface IntegrationDeleteInput {
  id: string;
}

export interface IntegrationHealthCheckInput {
  id: string;
}

export interface IntegrationSetEnabledInput {
  id: string;
  enabled: boolean;
}

/** Redacted DTO returned by the managed_project_list command. */
export interface ManagedProjectSettings {
  id: string;
  integrationId: string;
  projectId: string;
  projectKey: string;
  projectName: string;
  confluenceSpace?: import("./confluence").ConfluenceSpace;
  boardId?: string;
  sourceSprintId?: string;
  sourceSprintName?: string;
  storyPointsFieldId?: string;
  competencyFieldId?: string;
  subtaskIssueTypeId?: string;
  defaultTeamPresetId?: string;
  defaultTaskSprintId?: string;
  defaultTaskSprintName?: string;
  defaultEpicLinkKey?: string;
  defaultEpicLinkSummary?: string;
  epicLinkJql: string;
  enabled: boolean;
  lastMetadataRefreshAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ManagedProjectSaveInput {
  id?: string;
  integrationId: string;
  jiraProjectId: string;
  jiraProjectKey: string;
  jiraProjectName: string;
  confluenceSpace?: import("./confluence").ConfluenceSpace;
  boardId?: string;
  sourceSprintId?: string;
  sourceSprintName?: string;
  storyPointsFieldId?: string;
  competencyFieldId?: string;
  subtaskIssueTypeId?: string;
  defaultTeamPresetId?: string;
  defaultTaskSprintId?: string;
  defaultTaskSprintName?: string;
  defaultEpicLinkKey?: string;
  defaultEpicLinkSummary?: string;
  epicLinkJql?: string;
  enabled: boolean;
}

export interface JiraProjectValidation {
  projectId: string;
  projectKey: string;
  projectName: string;
}

export interface JiraProjectValidationInput {
  integrationId: string;
  projectKey: string;
}

export interface JiraProjectOption {
  id: string;
  key: string;
  name: string;
}

export interface JiraBoardOption {
  id: string;
  name: string;
}

export interface JiraSprintOption {
  id: string;
  name: string;
  state: "future" | "active" | "closed" | "unknown";
}

export interface JiraFieldOption {
  id: string;
  name: string;
}

export interface JiraIssueTypeOption {
  id: string;
  name: string;
  subtask: boolean;
}

export interface ManagedProjectDiscovery {
  availability: "available" | "unavailable";
  reason?: string;
  projects: JiraProjectOption[];
  boards: JiraBoardOption[];
  sourceSprints: JiraSprintOption[];
  fields: JiraFieldOption[];
  issueTypes: JiraIssueTypeOption[];
}

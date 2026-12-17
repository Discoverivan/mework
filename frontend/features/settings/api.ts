import { invoke } from "@tauri-apps/api/core";
import { matchesSelectedAiProvider } from "@/shared/contracts/settings";
import { APP_EVENT, emitAppEvent, subscribeAppEvent } from "@/app/app-events";
import type {
  AiSettings,
  AiActionSettingsScope,
  ActionPromptDraft,
  ActionSettingsSaveResult,
  AiProvider,
  AiCliProviderId,
  AiSettingsPageData,
  OpenAiCompatibleProviderSaveInput,
  VoiceProvider,
  IntegrationDeleteInput,
  IntegrationHealthCheckInput,
  IntegrationRedacted,
  IntegrationSaveInput,
  IntegrationSaveResult,
  IntegrationSetEnabledInput,
} from "../../shared/contracts/settings";

const AI_CLI_RECOVERY_DELAY_MS = 5_000;

let aiSettingsRequest: Promise<AiSettingsPageData> | null = null;
let aiSettingsCache: AiSettingsPageData | null = null;
let aiSettingsSnapshot: AiSettingsPageData | null = null;
let aiSettingsRequestRevision = 0;
let lastMutationRevision = 0;
let aiCliRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
let integrationHealthRequest: Promise<IntegrationRedacted[]> | null = null;

function scheduleAiCliRecovery(missingProvider: NonNullable<AiSettings["provider"]>): void {
  if (aiCliRecoveryTimer !== null) return;
  aiCliRecoveryTimer = setTimeout(() => {
    aiCliRecoveryTimer = null;
    void getAiSettings().then((rechecked) => {
      if (rechecked.settings.provider !== missingProvider) return;
      const provider = rechecked.providers.find((candidate) => candidate.id === missingProvider);
      if (provider?.status !== "not_found") emitAppEvent(APP_EVENT.aiSettingsChanged, rechecked);
    }).catch(() => scheduleAiCliRecovery(missingProvider));
  }, AI_CLI_RECOVERY_DELAY_MS);
}

function cacheStableAiSettings(value: AiSettingsPageData): AiSettingsPageData {
  aiSettingsSnapshot = value;
  const selectedProvider = value.providers.find((provider) => matchesSelectedAiProvider(value.settings, provider));
  const cliMissing = selectedProvider?.status === "not_found";
  const transient = value.providers.some((provider) =>
    provider.status === "loading" || provider.status === "unavailable"
  );
  if (!transient && !cliMissing) {
    aiSettingsCache = value;
  } else {
    aiSettingsCache = null;
  }
  if (cliMissing && value.settings.provider) {
    scheduleAiCliRecovery(value.settings.provider);
  } else if (aiCliRecoveryTimer !== null) {
    clearTimeout(aiCliRecoveryTimer);
    aiCliRecoveryTimer = null;
  }
  return value;
}

function cacheMutatedAiSettings(value: AiSettingsPageData): AiSettingsPageData {
  lastMutationRevision = ++aiSettingsRequestRevision;
  aiSettingsRequest = null;
  return cacheStableAiSettings(value);
}

// Other settings commands can return a provider list inspected before a row save finished.
function cacheSettingsResponse(value: AiSettingsPageData): AiSettingsPageData {
  const providers = value.providers.map((provider) => {
    const current = aiSettingsSnapshot?.providers.find((row) =>
      row.id === provider.id && row.instanceId === provider.instanceId);
    if (current?.maxConcurrentRequests == null || current.maxConcurrentRequests === provider.maxConcurrentRequests) {
      return provider;
    }
    return { ...provider, maxConcurrentRequests: current.maxConcurrentRequests };
  });
  return cacheMutatedAiSettings({ ...value, providers });
}

// The API owns the session cache; event consumers never repeat provider inspection.
const unsubscribeAiSettings = subscribeAppEvent(APP_EVENT.aiSettingsChanged, cacheMutatedAiSettings);
import.meta.hot?.dispose(() => {
  unsubscribeAiSettings();
  if (aiCliRecoveryTimer !== null) clearTimeout(aiCliRecoveryTimer);
});

export function getCachedAiSettings(): AiSettingsPageData | null {
  return aiSettingsSnapshot;
}

export function getAiSettings(): Promise<AiSettingsPageData> {
  if (aiSettingsCache) {
    return Promise.resolve(aiSettingsCache);
  }
  if (aiSettingsRequest) return aiSettingsRequest;

  aiSettingsCache = null;
  const revision = ++aiSettingsRequestRevision;
  const request = invoke<AiSettingsPageData>("ai_settings").then((value) => {
    // Callers can display or republish the result even when this read no longer owns the cache.
    if (revision < lastMutationRevision && aiSettingsSnapshot) return aiSettingsSnapshot;
    return revision === aiSettingsRequestRevision ? cacheStableAiSettings(value) : value;
  });
  const sharedRequest = request.finally(() => {
    if (aiSettingsRequest === sharedRequest) aiSettingsRequest = null;
  });
  aiSettingsRequest = sharedRequest;
  return sharedRequest;
}

export function refreshAiSettings(): Promise<AiSettingsPageData> {
  aiSettingsCache = null;
  aiSettingsRequest = null;
  return getAiSettings();
}

export async function refreshAiProvider(provider: AiProvider): Promise<void> {
  const refreshed = await invoke<AiProvider>("ai_provider_refresh", {
    provider: provider.id, instanceId: provider.instanceId ?? null,
  });
  updateCachedProvider(provider, () => refreshed);
}

export async function saveAiProviderConcurrency(provider: AiProvider, maxConcurrentRequests: number): Promise<void> {
  await invoke<void>("save_ai_provider_concurrency", {
    provider: provider.id, providerInstanceId: provider.instanceId ?? null, maxConcurrentRequests,
  });
  updateCachedProvider(provider, (current) => ({ ...current, maxConcurrentRequests }));
}

function updateCachedProvider(provider: AiProvider, update: (current: AiProvider) => AiProvider) {
  // Merge into the latest snapshot: another provider may have finished meanwhile.
  if (!aiSettingsSnapshot) return;
  const matches = (candidate: AiProvider) => candidate.id === provider.id
    && candidate.instanceId === provider.instanceId;
  if (!aiSettingsSnapshot.providers.some(matches)) return;
  const updated = cacheMutatedAiSettings({
    ...aiSettingsSnapshot,
    providers: aiSettingsSnapshot.providers.map((candidate) => matches(candidate) ? update(candidate) : candidate),
  });
  emitAppEvent(APP_EVENT.aiSettingsChanged, updated);
}

export const saveAiSettings = (settings: AiSettings) =>
  invoke<AiSettingsPageData>("ai_settings_save", { settings }).then(cacheSettingsResponse);

export const saveAiActionSettings = (scope: AiActionSettingsScope, settings: AiSettings, prompt: ActionPromptDraft | null) =>
  invoke<ActionSettingsSaveResult>("ai_action_settings_save", { request: { scope, settings, prompt } }).then((saved) => {
    const ai = cacheSettingsResponse(saved.ai);
    if (saved.prompt) emitAppEvent(APP_EVENT.aiPromptSettingsChanged, saved.prompt);
    if (saved.arbiterPrompt) emitAppEvent(APP_EVENT.aiPromptSettingsChanged, saved.arbiterPrompt);
    return { ...saved, ai };
  });

export const saveOpenAiCompatibleProvider = (input: OpenAiCompatibleProviderSaveInput) =>
  invoke<AiSettingsPageData>("ai_openai_compatible_save", { request: input }).then(cacheSettingsResponse);

export const addVoiceProvider = (request: { kind: VoiceProvider["kind"]; baseUrl?: string; model?: string; apiKey?: string }) =>
  invoke<AiSettingsPageData>("voice_provider_add", { request }).then(cacheSettingsResponse);
export const deleteVoiceProvider = (id: string) =>
  invoke<AiSettingsPageData>("voice_provider_delete", { id }).then(cacheSettingsResponse);

export const addAiCliProvider = (provider: AiCliProviderId) =>
  invoke<AiSettingsPageData>("ai_provider_add", { provider }).then(cacheSettingsResponse);

export const inspectAiCliProvider = (provider: AiCliProviderId) =>
  invoke<AiProvider>("ai_cli_candidate_inspect", { provider });

export const deleteAiProvider = (provider: AiSettings["provider"], instanceId?: string | null) =>
  invoke<AiSettingsPageData>("ai_provider_delete", { provider, instanceId: instanceId ?? null }).then(cacheSettingsResponse);

export const listIntegrations = () => invoke<IntegrationRedacted[]>("integration_list");

export const saveIntegration = (input: IntegrationSaveInput) =>
  invoke<IntegrationSaveResult>("integration_save", { request: input });

export const refreshIntegrationHealth = (input: IntegrationHealthCheckInput) =>
  invoke<IntegrationRedacted>("integration_health_check", { id: input.id });

export function refreshAllIntegrationsHealth(): Promise<IntegrationRedacted[]> {
  if (integrationHealthRequest) return integrationHealthRequest;

  const request = invoke<IntegrationRedacted[]>("integration_health_check_all");
  const sharedRequest = request.finally(() => {
    if (integrationHealthRequest === sharedRequest) integrationHealthRequest = null;
  });
  integrationHealthRequest = sharedRequest;
  return sharedRequest;
}

export const deleteIntegration = (input: IntegrationDeleteInput) =>
  invoke<void>("integration_delete", { ...input });

export const setIntegrationEnabled = (input: IntegrationSetEnabledInput) =>
  invoke<IntegrationRedacted>("integration_set_enabled", { ...input });

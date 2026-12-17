import { Hint } from "@/components/ui/tooltip";
import { FieldValidationHint } from "@/components/shared/FieldValidationHint";
import { isAiSettingsFieldError, type AiSettingsSaveError } from "@/shared/contracts/settings";
import { AlertTriangle, CheckCircle2, Circle, CircleHelp, Loader2, Pencil, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { StatusToast } from "@/components/shared/StatusToast";
import { PageHeader } from "@/components/shared/PageHeader";
import { ActionSettingsSection, type AdvancedActionControls } from "./prompts/ActionSettingsSection";
import { AiRetriesField } from "./AiRetriesField";
import { AiAdvancedSettingsDialog, type AiAdvancedSettingsExtras } from "./AiAdvancedSettingsDialog";
import { AiExecutionSettingsFields } from "./AiExecutionSettingsFields";
import { AiModeSelect, AiOverrideEditor } from "./AiOverrideEditor";
import { aiSectionChanged, copyAiSection, rebaseAiDraft } from "./action-settings-drafts";
import { ReviewArbitrationSettings, ReviewModeControl } from "./ReviewArbitrationSettings";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InfoPopover } from "@/components/shared/InfoPopover";
import { ManualNumberField } from "@/components/shared/ManualNumberField";
import { DEFAULT_MAX_CONCURRENT_REQUESTS, DEFAULT_REVIEW_ARBITRATION } from "@/shared/contracts/settings";
import { AiProviderSelectContent } from "./AiProviderSelectContent";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { CreateButton } from "@/components/shared/CreateButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { StoredSecretInput } from "@/components/shared/StoredSecretInput";
import { Label } from "@/components/ui/label";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useKeyedOperation } from "@/shared/use-keyed-operation";
import { APP_EVENT, emitAppEvent, subscribeAppEvent } from "@/app/app-events";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  AiProvider,
  AiCliProviderId,
  AiProviderStatus,
  AiReasoning,
  AiSettings,
  AiSettingsPageData,
  AiSettingsProfile,
  AiActionSettingsScope,
  ActionPromptDraft,
  IntegrationHealth,
  IntegrationHealthStatus,
  IntegrationKind,
  IntegrationRedacted,
  IntegrationSaveInput,
} from "../../shared/contracts/settings";
import {
  deleteIntegration,
  deleteAiProvider,
  addAiCliProvider,
  inspectAiCliProvider,
  getAiSettings,
  getCachedAiSettings,
  listIntegrations,
  refreshAiProvider,
  saveAiProviderConcurrency,
  refreshIntegrationHealth,
  saveAiActionSettings,
  saveIntegration,
  saveOpenAiCompatibleProvider,
  addVoiceProvider,
  deleteVoiceProvider,
} from "./api";
import { validateJiraProjectKey } from "./planning-projects/api";
import { resolveConfluenceSpace } from "../confluence/api";
import { ManagedProjectsSettings } from "./planning-projects/ManagedProjectsSettings";
import { GeneralSettingsPage } from "./general/GeneralSettingsPage";
import { useI18n } from "@/i18n/context";
import type { TranslationKey } from "@/i18n/locales/en";
import { ensureMicrophonePermission, openMicrophoneSettings as openNativeMicrophoneSettings } from "@/shared/contracts/microphone-permissions";
import type { MicrophonePermissionOutcome } from "@/shared/contracts/microphone-permissions";

type MicrophoneInventoryResult = {
  devices: MediaDeviceInfo[];
  permissionDenied: boolean;
  errorKey?: TranslationKey;
  showSettingsAction?: boolean;
};

type IntegrationForm = {
  baseUrl: string;
  secret: string;
  allowInsecureTls: boolean;
};

type OpenAiCompatibleForm = {
  baseUrl: string;
  alias: string;
  token: string;
  allowInsecureTls: boolean;
};

type HealthConfirmation = {
  kind: IntegrationKind;
  provider: Provider;
  health: IntegrationHealth;
  saveInput?: IntegrationSaveInput;
};

type Provider = {
  kind: IntegrationKind;
  label: string;
  descriptionKey: TranslationKey;
  placeholder: string;
};

const PROVIDERS: Provider[] = [
  {
    kind: "jira",
    label: "Jira",
    descriptionKey: "settings.data.jiraDescription",
    placeholder: "https://jira.example.com",
  },
  {
    kind: "bitbucket",
    label: "Bitbucket",
    descriptionKey: "settings.data.bitbucketDescription",
    placeholder: "https://bitbucket.example.com",
  },
  {
    kind: "confluence",
    label: "Confluence",
    descriptionKey: "settings.data.confluenceDescription",
    placeholder: "https://confluence.example.com",
  },
];

function errorMessage(error: unknown, fallback: string): string {
  const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message
    : error instanceof Error ? error.message : typeof error === "string" ? error : fallback;
  return message
    .replace(/\b(?:token|pat|password|secret)\b\s*["']?\s*[:=]\s*["']?[^\s,"'}]+["']?/gi, "credential details redacted")
    .replace(/\bauthorization\b\s*[:=]\s*[^\n]*/gi, "authorization details redacted")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]");
}

function emptyForm(): IntegrationForm {
  return { baseUrl: "", secret: "", allowInsecureTls: false };
}

function emptyOpenAiCompatibleForm(): OpenAiCompatibleForm {
  return { baseUrl: "", alias: "", token: "", allowInsecureTls: false };
}

function isAllowedOpenAiUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const localHttp = parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    return (parsed.protocol === "https:" || localHttp)
      && !parsed.username
      && !parsed.password
      && !parsed.search
      && !parsed.hash;
  } catch {
    return false;
  }
}


function formForIntegration(integration: IntegrationRedacted): IntegrationForm {
  return {
    baseUrl: integration.baseUrl,
    secret: "",
    allowInsecureTls: integration.allowInsecureTls ?? false,
  };
}

function replaceIntegration(
  integrations: IntegrationRedacted[],
  nextIntegration: IntegrationRedacted,
): IntegrationRedacted[] {
  const existingIndex = integrations.findIndex((integration) => integration.id === nextIntegration.id);
  if (existingIndex >= 0) {
    return integrations.map((integration, index) =>
      index === existingIndex ? nextIntegration : integration,
    );
  }

  return [
    ...integrations.filter((integration) => integration.kind !== nextIntegration.kind),
    nextIntegration,
  ];
}

function healthStatusFor(integration: IntegrationRedacted): IntegrationHealthStatus {
  return integration.healthStatus ?? "unknown";
}

const HEALTH_LABEL_KEYS: Record<IntegrationHealthStatus, TranslationKey> = {
  working: "settings.health.working",
  unavailable: "settings.health.unavailable",
  unknown: "settings.health.unknown",
};

const AI_REASONING_OPTIONS: AiReasoning[] = ["minimal", "low", "medium", "high", "xhigh"];
const ADD_MENU_ITEM_CLASS = "px-3";

const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: null,
  model: "",
  reasoning: "medium",
  fastMode: false,
  tokenBurner: null,
  sprintSummary: null,
  retries: { default: 0, actions: { taskCreation: null, pullRequestReview: null, tokenBurner: null, sprintSummary: null } },
};

const INITIAL_AI_DATA: AiSettingsPageData = { settings: DEFAULT_AI_SETTINGS, providers: [], voiceProviders: [] };
const UNAVAILABLE_AI_DATA: AiSettingsPageData = INITIAL_AI_DATA;

const AI_STATUS_LABEL_KEYS: Record<AiProviderStatus, TranslationKey> = {
  loading: "settings.status.loading",
  connected: "settings.status.connected",
  not_configured: "settings.status.notConfigured",
  not_found: "settings.status.cliNotFound",
  not_authenticated: "settings.status.signInRequired",
  unavailable: "settings.status.unavailable",
};

function aiStatusIcon(status: AiProviderStatus) {
  if (status === "loading") return <Loader2 className="size-4 animate-spin" aria-hidden="true" />;
  if (status === "connected") return <CheckCircle2 className="size-4 text-success" aria-hidden="true" />;
  if (status === "not_configured" || status === "not_found") return <Circle className="size-4" aria-hidden="true" />;
  return <AlertTriangle className="size-4 text-warning" aria-hidden="true" />;
}

function modelForAiProvider(provider: AiProvider | null | undefined, currentModel: string): string {
  if (!provider) return "";
  if (provider.models.includes(currentModel)) return currentModel;
  return provider.models.length === 1 ? provider.models[0] : "";
}

function aiProviderReady(provider: AiProvider | undefined, model: string): boolean {
  return provider?.available === true
    && provider.status === "connected"
    && provider.models.includes(model);
}

function aiProviderVersion(provider: AiProvider): string | undefined {
  return provider.version?.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?/)?.[0];
}


export type SettingsSection = "general" | "ai" | "integrations" | "projects";
type AiSettingsScope = "default" | "taskCreation" | "pullRequestReview" | "reviewArbiter" | "tokenBurner" | "sprintSummary";
type AiActivity = Exclude<AiSettingsScope, "default" | "reviewArbiter">;

const AI_ACTION_PREFIXES: Record<AiActivity, string> = {
  taskCreation: "ai-task",
  pullRequestReview: "ai-review",
  tokenBurner: "ai-token-burner",
  sprintSummary: "ai-sprint-summary",
};

function aiProviderMessage(provider: AiProvider | undefined, t: ReturnType<typeof useI18n>["t"]): string | undefined {
  const keys = ["settings.pi.notFound", "settings.pi.unavailable", "settings.pi.updateRequired", "settings.pi.configure", "settings.pi.subscriptionEmpty", "settings.pi.subscriptionAuthRequired", "settings.pi.subscriptionUnavailable", "settings.opencode.notFound", "settings.opencode.unavailable", "settings.opencode.unsupported", "settings.opencode.configure"] as const;
  const key = keys.find((key) => key === provider?.message);
  return key ? t(key) : provider?.message;
}

const CLI_PROVIDER_OPTIONS: { id: AiCliProviderId; name: string }[] = [
  { id: "codex-cli", name: "Codex CLI" },
  { id: "claude-code-cli", name: "Claude Code CLI" },
  { id: "open-code-cli", name: "OpenCode CLI" },
  { id: "hermes-cli", name: "Hermes CLI" },
  { id: "pi-cli", name: "Pi CLI" },
];

interface SettingsPageProps {
  section?: SettingsSection;
  focusActivity?: "token-burner";
  mockMode?: boolean;
}

type CliInspection =
  | { state: "checking" }
  | { state: "ready"; provider: AiProvider }
  | { state: "error"; message: string };

export function SettingsPage({ section = "integrations", focusActivity, mockMode = false }: SettingsPageProps) {
  const { t } = useI18n();
  const [integrations, setIntegrations] = useState<IntegrationRedacted[]>([]);
  const [aiData, setAiData] = useState<AiSettingsPageData>(() => getCachedAiSettings() ?? INITIAL_AI_DATA);
  const [aiDraft, setAiDraft] = useState<AiSettings>(() => getCachedAiSettings()?.settings ?? DEFAULT_AI_SETTINGS);
  const [reviewCountValid, setReviewCountValid] = useState(true);
  const [executionValidity, setExecutionValidity] = useState<Partial<Record<AiSettingsScope, boolean>>>({});
  const [reviewCountReset, setReviewCountReset] = useState(0);
  const [aiSaving, setAiSaving] = useState(false);
  const aiAdvancedRetrySnapshots = useRef<Partial<Record<AiSettingsScope, number | null>>>({});
  const [aiSavingScopes, setAiSavingScopes] = useState<AiSettingsScope[]>([]);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiFieldError, setAiFieldError] = useState<AiSettingsSaveError | null>(null);
  const [aiSaveNotice, setAiSaveNotice] = useState<{ key: TranslationKey; revision: number } | null>(null);
  const [instructionsSaving, setInstructionsSaving] = useState(false);
  const [instructionsLoading, setInstructionsLoading] = useState(false);
  const handleInstructionsSaving = useCallback((saving: boolean) => {
    setInstructionsSaving(saving);
    if (saving) setAiSaveNotice(null);
  }, []);
  const aiSaveNoticeRevision = useRef(0);
  const showAiSaveNotice = useCallback((key: TranslationKey) => {
    setAiSaveNotice({ key, revision: ++aiSaveNoticeRevision.current });
  }, []);
  const [aiStatusScope, setAiStatusScope] = useState<AiSettingsScope>("default");
  const aiSaveRevisionRef = useRef(0);
  const aiSavePendingRef = useRef(false);
  const [openAiDialogOpen, setOpenAiDialogOpen] = useState(false);
  const [addAiMenuOpen, setAddAiMenuOpen] = useState(false);
  const [selectedAiGroup, setSelectedAiGroup] = useState<"cli" | "api" | "voice">("cli");
  const [voiceDialogOpen, setVoiceDialogOpen] = useState(false);
  const [voiceKind, setVoiceKind] = useState<"gpt-transcribe" | "openai-compatible">("gpt-transcribe");
  const [voiceBaseUrl, setVoiceBaseUrl] = useState("");
  const [voiceModel, setVoiceModel] = useState("");
  const [voiceApiKey, setVoiceApiKey] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [microphoneLoading, setMicrophoneLoading] = useState(false);
  const [microphoneError, setMicrophoneError] = useState<TranslationKey | null>(null);
  const [microphoneShowSettingsAction, setMicrophoneShowSettingsAction] = useState(false);
  const [microphoneInventoryReady, setMicrophoneInventoryReady] = useState(false);
  const [microphonePermissionDenied, setMicrophonePermissionDenied] = useState(false);
  const [microphoneInventoryRevision, setMicrophoneInventoryRevision] = useState(0);
  const microphoneRequest = useRef(0);
  const microphoneInventoryRequest = useRef<Promise<MicrophoneInventoryResult> | null>(null);
  const microphoneNativePermission = useRef<MicrophonePermissionOutcome>("unsupported");
  const microphoneResetAttempted = useRef<string | null>(null);
  const microphoneInventoryIsFresh = useRef(false);
  const microphoneMounted = useRef(true);
  const [addingAiProvider, setAddingAiProvider] = useState<AiCliProviderId | null>(null);
  const addingAi = addingAiProvider !== null;
  const [cliInspections, setCliInspections] = useState<Partial<Record<AiCliProviderId, CliInspection>>>({});
  const cliInspectionRevisionRef = useRef<Partial<Record<AiCliProviderId, number>>>({});
  const [cliAddError, setCliAddError] = useState<string | null>(null);
  const [deletingAiProvider, setDeletingAiProvider] = useState<AiProvider | null>(null);
  const [aiDeleting, setAiDeleting] = useState(false);
  const [aiDeleteError, setAiDeleteError] = useState<string | null>(null);
  const [concurrencyErrors, setConcurrencyErrors] = useState<Record<string, boolean>>({});
  const { pendingKeys: savingLimits, run: runLimitSave } = useKeyedOperation<string>();
  const { pendingKeys: refreshingAiProviders, run: runAiProviderRefresh } = useKeyedOperation<string>();
  const [aiProviderRefreshError, setAiProviderRefreshError] = useState<string | null>(null);
  const [editingOpenAiId, setEditingOpenAiId] = useState<string | undefined>();
  const [editingOpenAiHasToken, setEditingOpenAiHasToken] = useState(false);
  const [openAiForm, setOpenAiForm] = useState<OpenAiCompatibleForm>(emptyOpenAiCompatibleForm);
  const [openAiSaving, setOpenAiSaving] = useState(false);
  const [openAiError, setOpenAiError] = useState<string | null>(null);
  const [selectedKind, setSelectedKind] = useState<IntegrationKind | null>(null);
  const [deletingIntegrationKind, setDeletingIntegrationKind] = useState<IntegrationKind | null>(null);
  const [integrationDeleteError, setIntegrationDeleteError] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<IntegrationKind, IntegrationForm>>({
    jira: emptyForm(),
    bitbucket: emptyForm(),
    confluence: emptyForm(),
  });
  const [loading, setLoading] = useState(() => section !== "ai" || !getCachedAiSettings());
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<"save" | "delete" | null>(null);
  const { pendingKeys: healthCheckKinds, run: runHealthCheck } = useKeyedOperation<IntegrationKind>();
  const [actionKind, setActionKind] = useState<IntegrationKind | null>(null);
  const [healthConfirmation, setHealthConfirmation] = useState<HealthConfirmation | null>(null);
  const [healthCheckConfirmations, setHealthCheckConfirmations] = useState<HealthConfirmation[]>([]);

  useEffect(() => {
    if (healthConfirmation || selectedKind || deletingIntegrationKind || action || healthCheckConfirmations.length === 0) return;
    setHealthConfirmation(healthCheckConfirmations[0]);
    setHealthCheckConfirmations((current) => current.slice(1));
  }, [healthConfirmation, selectedKind, deletingIntegrationKind, action, healthCheckConfirmations]);

  useEffect(() => {
    if (section === "general") {
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    if (section === "ai") {
      const cached = getCachedAiSettings();
      if (cached) {
        setAiData(cached);
        setAiDraft(cached.settings);
        setLoading(false);
      }
      setAiError(null);
      setAiFieldError(null);
      void getAiSettings()
        .then((loadedAiData) => {
          if (!active) return;
          setAiData(loadedAiData);
          setAiDraft(loadedAiData.settings);
        })
        .catch(() => {
          if (!active) return;
          if (!getCachedAiSettings()) setAiData(UNAVAILABLE_AI_DATA);
          setAiError(t("settings.error.loadAiSettings"));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    void listIntegrations()
      .then((loadedIntegrations) => {
        if (!active) return;
        setIntegrations(loadedIntegrations);
        setForms((current) => {
          const next = { ...current };
          for (const integration of loadedIntegrations) {
            next[integration.kind] = formForIntegration(integration);
          }
          return next;
        });
      })
      .catch(() => {
        if (active) setError(t("settings.error.loadIntegrations"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [focusActivity, retry, section, t]);

  useEffect(() => {
    if (section !== "ai") return;
    return subscribeAppEvent(APP_EVENT.aiSettingsChanged, (updated) => {
      setAiData((previous) => {
        setAiDraft((current) => rebaseAiDraft(current, previous.settings, updated.settings));
        return updated;
      });
      setAiError(null);
      setAiFieldError(null);
    });
  }, [section]);

  useEffect(() => {
    return subscribeAppEvent(APP_EVENT.integrationsHealthRefreshed, (loadedIntegrations) => {
      if (!Array.isArray(loadedIntegrations)) return;
      setIntegrations(loadedIntegrations);
      setForms((current) => {
        const next = { ...current };
        for (const integration of loadedIntegrations) {
          next[integration.kind] = formForIntegration(integration);
        }
        return next;
      });
    });
  }, []);

  const selectedIntegration = useMemo(
    () => (selectedKind ? integrations.find((integration) => integration.kind === selectedKind) : undefined),
    [integrations, selectedKind],
  );
  const integrationToDelete = deletingIntegrationKind
    ? integrations.find((integration) => integration.kind === deletingIntegrationKind)
    : undefined;
  const deletingIntegrationProvider = PROVIDERS.find((candidate) => candidate.kind === deletingIntegrationKind);
  const availableIntegrationProviders = PROVIDERS.filter((candidate) =>
    !integrations.some((integration) => integration.kind === candidate.kind));
  const selectedAiProvider = aiData.providers.find((provider) => provider.id === aiDraft.provider
    && (provider.id !== "openai-compatible" || (provider.instanceId ?? "legacy") === (aiDraft.providerInstanceId ?? "legacy")));
  const cliProviders = aiData.providers.filter((provider) => provider.id !== "openai-compatible").sort((a, b) => CLI_PROVIDER_OPTIONS.findIndex((option) => option.id === a.id) - CLI_PROVIDER_OPTIONS.findIndex((option) => option.id === b.id));
  const apiProviders = aiData.providers.filter((provider) => provider.id === "openai-compatible");
  const visibleAiProviders = selectedAiGroup === "cli" ? cliProviders : apiProviders;
  const voiceProviders = aiData.voiceProviders ?? [];
  const pendingCliProvider = selectedAiGroup === "cli"
    ? CLI_PROVIDER_OPTIONS.find(({ id }) => id === addingAiProvider)
    : undefined;
  const allCliAdded = CLI_PROVIDER_OPTIONS.every(({ id }) => cliProviders.some((provider) => provider.id === id));
  const cliMenuOptions = CLI_PROVIDER_OPTIONS
    .filter(({ id }) => !cliProviders.some((provider) => provider.id === id))
    .map((option) => {
      const inspection = cliInspections[option.id];
      const ready = inspection?.state === "ready"
        && inspection.provider.available
        && inspection.provider.status === "connected"
        && inspection.provider.models.length > 0;
      const reason = inspection?.state === "error" ? inspection.message
        : inspection?.state === "ready" && !ready
          ? (inspection.provider.id === "pi-cli" || inspection.provider.id === "open-code-cli")
            ? aiProviderMessage(inspection.provider, t)
            : inspection.provider.status === "not_found"
            ? t("settings.aiProviders.cliNotFound", { provider: option.name })
            : inspection.provider.status === "connected" && inspection.provider.models.length === 0
              ? t("settings.ai.noModels")
              : aiProviderMessage(inspection.provider, t) ?? t(AI_STATUS_LABEL_KEYS[inspection.provider.status])
          : inspection?.state === "checking" ? t("settings.aiProviders.checkingCli") : null;
      return { ...option, ready, reason, checking: inspection?.state === "checking" || !inspection };
    })
    ;
  const aiLoading = aiData?.providers.some((provider) => provider.status === "loading") === true;
  const aiReady = aiProviderReady(selectedAiProvider, aiDraft.model);
  const provider = selectedKind
    ? PROVIDERS.find((candidate) => candidate.kind === selectedKind)
    : undefined;
  const form = selectedKind ? forms[selectedKind] : undefined;
  const controlsDisabled = action !== null;

  useEffect(() => {
    setSelectedAiGroup((current) => {
      if (current === "cli" && cliProviders.length === 0 && apiProviders.length > 0) return "api";
      if (current === "api" && apiProviders.length === 0 && cliProviders.length > 0) return "cli";
      return current;
    });
  }, [aiData.providers]);

  const checkCliProvider = useCallback(async (id: AiCliProviderId) => {
    const revision = (cliInspectionRevisionRef.current[id] ?? 0) + 1;
    cliInspectionRevisionRef.current[id] = revision;
    setCliInspections((current) => ({ ...current, [id]: { state: "checking" } }));
    try {
      const provider = await inspectAiCliProvider(id);
      if (cliInspectionRevisionRef.current[id] === revision) {
        setCliInspections((current) => ({ ...current, [id]: { state: "ready", provider } }));
      }
    } catch (checkError) {
      if (cliInspectionRevisionRef.current[id] === revision) {
        setCliInspections((current) => ({ ...current, [id]: { state: "error", message: errorMessage(checkError, t("common.unknownError")) } }));
      }
    }
  }, [t]);

  useEffect(() => {
    if (!addAiMenuOpen) return;
    for (const { id } of CLI_PROVIDER_OPTIONS) {
      if (!aiData.providers.some((provider) => provider.id === id)) void checkCliProvider(id);
    }
  }, [addAiMenuOpen, aiData.providers, checkCliProvider]);

  const validateProjectKey = useCallback(
    (projectKey: string, integrationId?: string) => {
      const jira = integrations.find(
        (integration) =>
          integration.kind === "jira" && integration.enabled && (!integrationId || integration.id === integrationId),
      );
      if (!jira) return Promise.reject(new Error(t("teams.integrationRequired")));
      return validateJiraProjectKey({ integrationId: jira.id, projectKey });
    },
    [integrations, t],
  );

  const resolveTeamConfluenceSpace = useCallback(
    (keyOrUrl: string, integrationId?: string) => {
      const confluence = integrations.find(
        (integration) => integration.kind === "confluence"
          && integration.enabled
          && (!integrationId || integration.id === integrationId),
      );
      if (!confluence) return Promise.reject(new Error(t("teams.confluenceIntegrationRequired")));
      return resolveConfluenceSpace(confluence.id, keyOrUrl);
    },
    [integrations, t],
  );

  const hasJiraIntegration = integrations.some((integration) => integration.kind === "jira");

  function sectionReady(scope: AiActionSettingsScope) {
    if ((scope === "default" ? aiDraft.provider : aiDraft[scope]) && executionValidity[scope] === false) return false;
    if (scope === "pullRequestReview" && aiDraft.reviewArbitration?.enabled && aiDraft.reviewArbiter && executionValidity.reviewArbiter === false) return false;
    if (scope === "pullRequestReview" && aiDraft.reviewArbitration?.enabled && !reviewCountValid) return false;
    if (scope === "default") {
      const selectionChanged = aiDraft.provider !== aiData.settings.provider
        || (aiDraft.providerInstanceId ?? null) !== (aiData.settings.providerInstanceId ?? null)
        || aiDraft.model !== aiData.settings.model;
      return !selectionChanged || Boolean(aiDraft.provider && aiReady);
    }
    const profiles = scope === "pullRequestReview"
      ? [[aiDraft.pullRequestReview, aiData.settings.pullRequestReview], [aiDraft.reviewArbiter, aiData.settings.reviewArbiter]]
      : [[aiDraft[scope], aiData.settings[scope]]];
    return profiles.every(([draft, saved]) => {
      if (!draft || JSON.stringify(draft) === JSON.stringify(saved)) return true;
      const provider = aiData.providers.find((candidate) => candidate.id === draft.provider
        && (candidate.id !== "openai-compatible" || (candidate.instanceId ?? "legacy") === (draft.providerInstanceId ?? "legacy")));
      return aiProviderReady(provider, draft.model);
    });
  }

  async function saveActionSection(scope: AiActionSettingsScope, prompt: ActionPromptDraft | null) {
    if (aiSavePendingRef.current || aiDeleting) throw new Error("Settings save is already in progress");
    aiSavePendingRef.current = true;
    const revision = ++aiSaveRevisionRef.current;
    const requestedDraft = aiDraft;
    setAiSaving(true);
    setAiSavingScopes(scope === "pullRequestReview" ? [scope, "reviewArbiter"] : [scope]);
    setAiStatusScope(scope);
    setAiError(null);
    setAiFieldError(null);
    setAiSaveNotice(null);
    try {
      const saved = await saveAiActionSettings(scope, requestedDraft, prompt);
      if (aiSaveRevisionRef.current !== revision) throw new Error("Settings save was interrupted");
      setAiDraft((current) => copyAiSection(rebaseAiDraft(current, aiData.settings, saved.ai.settings), saved.ai.settings, scope));
      setAiData(saved.ai);
      emitAppEvent(APP_EVENT.aiSettingsChanged, saved.ai);
      showAiSaveNotice("settings.ai.saved");
      return [saved.prompt, saved.arbiterPrompt].filter((value) => value != null);
    } catch (saveError) {
      if (isAiSettingsFieldError(saveError)) {
        setAiFieldError(saveError);
        setAiStatusScope(saveError.scope);
      } else {
        setAiError(t("settings.error.saveAi", { error: errorMessage(saveError, t("common.unknownError")) }));
      }
      throw saveError;
    } finally {
      aiSavePendingRef.current = false;
      setAiSaving(false);
      setAiSavingScopes([]);
    }
  }

  function cancelActionSection(scope: AiActionSettingsScope) {
    setAiDraft((current) => copyAiSection(current, aiData.settings, scope));
    if (scope === "pullRequestReview") {
      setReviewCountValid(true);
      setReviewCountReset((current) => current + 1);
    }
    setAiError(null);
    setAiFieldError(null);
    setAiSaveNotice(null);
  }

  function renderRetries(action: AiSettingsScope, rows = false, inline = false) {
    const inheritedRetries = aiDraft.retries.default;
    const value = action === "default"
      ? inheritedRetries
      : aiDraft.retries.actions[action] ?? inheritedRetries;
    const id = `ai-retries-${action}${inline ? "-inline" : ""}`;
    return <AiRetriesField rows={rows} id={id} value={value} disabled={aiLoading || aiSavingScopes.includes(action)}
        onChange={(retries) => {
          setAiDraft((current) => ({
            ...current,
            retries: action === "default"
              ? { ...current.retries, default: retries }
              : { ...current.retries, actions: { ...current.retries.actions, [action]: retries } },
          }));
          setAiStatusScope(action === "default" ? "default" : action);
          setAiError(null);
          setAiFieldError(null);
        }} />;
  }

  function advancedAiExtras(scope: AiSettingsScope, controls?: AdvancedActionControls): AiAdvancedSettingsExtras {
    return {
      inline: renderInlineAiSettings(scope, controls),
      changeKey: JSON.stringify({ retries: scope === "default" ? aiDraft.retries.default : aiDraft.retries.actions[scope] ?? aiDraft.retries.default, prompt: controls?.changeKey }),
      afterModelSettings: controls?.afterModelSettings,
      onBeginEdit: () => {
        aiAdvancedRetrySnapshots.current[scope] = scope === "default" ? aiDraft.retries.default : aiDraft.retries.actions[scope] ?? null;
        controls?.begin();
      },
      onCancelEdit: () => {
        const retries = aiAdvancedRetrySnapshots.current[scope];
        setAiDraft((current) => ({ ...current, retries: scope === "default"
          ? { ...current.retries, default: retries ?? current.retries.default }
          : { ...current.retries, actions: { ...current.retries.actions, [scope]: retries ?? null } } }));
        controls?.cancel();
      },
      render: (profile) => <>
        {scope === "default" || profile ? <><Separator />{renderRetries(scope, true)}</> : null}
        {controls?.fields ? <><Separator />{controls.fields}</> : null}
      </>,
    };
  }

  useEffect(() => {
    microphoneMounted.current = true;
    return () => {
      microphoneMounted.current = false;
      microphoneRequest.current += 1;
    };
  }, []);

  const refreshMicrophones = useCallback(async () => {
    const request = ++microphoneRequest.current;
    microphoneInventoryIsFresh.current = false;
    setMicrophoneLoading(true);
    setMicrophoneInventoryReady(false);
    setMicrophonePermissionDenied(false);
    setMicrophoneError(null);
    setMicrophoneShowSettingsAction(false);
    let inventoryRequest: Promise<MicrophoneInventoryResult> | null = null;
    try {
      inventoryRequest = microphoneInventoryRequest.current;
      if (!inventoryRequest) {
        microphoneNativePermission.current = "unsupported";
        inventoryRequest = (async () => {
          const permission = await ensureMicrophonePermission();
          microphoneNativePermission.current = permission;
          if (permission !== "unsupported" && permission !== "authorized") {
            const errorKey: TranslationKey = permission === "denied"
              ? "settings.microphone.permissionDenied"
              : permission === "restricted"
                ? "settings.microphone.permissionRestricted"
                : "settings.microphone.permissionUnavailable";
            return { devices: [], permissionDenied: true, errorKey, showSettingsAction: true };
          }
          if (!navigator.mediaDevices?.enumerateDevices) throw new Error("unavailable");
          let devices = await navigator.mediaDevices.enumerateDevices();
          const enumeratedAudioInputs = devices.filter((device) => device.kind === "audioinput");
          let permissionDenied = false;
          let errorKey: TranslationKey | undefined;
          let showSettingsAction = false;
          if (enumeratedAudioInputs.length === 0 || enumeratedAudioInputs.some((device) => !device.label.trim())) {
            if (!navigator.mediaDevices.getUserMedia) throw new Error("unavailable");
            let stream: MediaStream | undefined;
            try {
              stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            } catch (error) {
              const errorName = error instanceof Error ? error.name : "";
              permissionDenied = errorName === "NotAllowedError" || errorName === "PermissionDeniedError";
              if (permissionDenied && permission === "authorized") {
                errorKey = "settings.microphone.webCaptureDenied";
                showSettingsAction = true;
              } else if (permissionDenied) {
                errorKey = "settings.microphone.permissionDeniedGeneric";
              } else if (errorName !== "NotFoundError") throw error;
            } finally {
              stream?.getTracks().forEach((track) => track.stop());
            }
            if (!permissionDenied) devices = await navigator.mediaDevices.enumerateDevices();
          }
          return { devices, permissionDenied, errorKey, showSettingsAction };
        })();
        microphoneInventoryRequest.current = inventoryRequest;
      }
      const { devices, permissionDenied, errorKey, showSettingsAction } = await inventoryRequest;
      if (!microphoneMounted.current || request !== microphoneRequest.current) return;
      const audioInputs = devices.filter((device) => device.kind === "audioinput" && device.deviceId.trim() && device.deviceId !== "default" && device.deviceId !== "__default__");
      setMicrophones(audioInputs);
      setMicrophonePermissionDenied(permissionDenied);
      microphoneInventoryIsFresh.current = !permissionDenied;
      setMicrophoneInventoryReady(!permissionDenied);
      setMicrophoneInventoryRevision((current) => current + 1);
      setMicrophoneShowSettingsAction(showSettingsAction ?? false);
      if (errorKey) setMicrophoneError(errorKey);
      else if (audioInputs.length === 0) setMicrophoneError("settings.microphone.none");
    } catch (error) {
      if (microphoneMounted.current && request === microphoneRequest.current) {
        const errorName = error instanceof Error ? error.name : "";
        const permissionDenied = errorName === "NotAllowedError" || errorName === "PermissionDeniedError";
        microphoneInventoryIsFresh.current = false;
        setMicrophonePermissionDenied(permissionDenied);
        setMicrophoneShowSettingsAction(permissionDenied && microphoneNativePermission.current === "authorized");
        setMicrophoneError(permissionDenied
          ? microphoneNativePermission.current === "authorized" ? "settings.microphone.webCaptureDenied" : "settings.microphone.permissionDeniedGeneric"
          : "settings.microphone.error");
        setMicrophoneInventoryReady(false);
      }
    } finally {
      if (microphoneInventoryRequest.current === inventoryRequest) microphoneInventoryRequest.current = null;
      if (microphoneMounted.current && request === microphoneRequest.current) setMicrophoneLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section !== "ai") return;
    void refreshMicrophones();
    return () => {
      microphoneRequest.current += 1;
      microphoneInventoryIsFresh.current = false;
    };
  }, [refreshMicrophones, section]);

  useEffect(() => {
    if (section !== "ai") return;
    const refreshOnFocus = () => void refreshMicrophones();
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [refreshMicrophones, section]);

  useEffect(() => {
    const selectedId = aiData.settings.microphoneDeviceId;
    if (
      section !== "ai"
      || !microphoneInventoryReady
      || !microphoneInventoryIsFresh.current
      || microphonePermissionDenied
      || microphoneLoading
      || loading
      || aiLoading
      || !selectedId
      || aiDraft.microphoneDeviceId !== selectedId
      || microphones.some((device) => device.deviceId === selectedId)
      || aiSavingScopes.includes("default")
      || aiSavePendingRef.current
      || aiDeleting
      || addingAi
      || openAiSaving
      || voiceBusy
    ) return;

    const attemptKey = `${microphoneInventoryRevision}:${selectedId}`;
    if (microphoneResetAttempted.current === attemptKey) return;
    microphoneResetAttempted.current = attemptKey;
    const previousSettings = aiData.settings;
    const resetSettings = { ...previousSettings, microphoneDeviceId: null };
    setAiSavingScopes((current) => current.includes("default") ? current : [...current, "default"]);
    void saveAiActionSettings("default", resetSettings, null)
      .then((saved) => {
        setAiData(saved.ai);
        setAiDraft((current) => rebaseAiDraft(current, previousSettings, saved.ai.settings));
        emitAppEvent(APP_EVENT.aiSettingsChanged, saved.ai);
        setAiError(null);
        setAiFieldError(null);
      })
      .catch(() => {
        setMicrophoneError("settings.microphone.saveError");
      })
      .finally(() => {
        setAiSavingScopes((current) => current.filter((scope) => scope !== "default"));
      });
  }, [
    aiData.settings,
    aiDeleting,
    addingAi,
    aiDraft.microphoneDeviceId,
    aiLoading,
    aiSavingScopes,
    loading,
    microphoneInventoryReady,
    microphoneInventoryRevision,
    microphoneLoading,
    microphonePermissionDenied,
    microphones,
    openAiSaving,
    section,
    t,
    voiceBusy,
  ]);

  function renderInlineAiSettings(scope: AiSettingsScope, controls?: AdvancedActionControls) {
    const profile = scope === "default" ? aiDraft.provider ? {
      provider: aiDraft.provider, providerInstanceId: aiDraft.providerInstanceId, model: aiDraft.model,
      reasoning: aiDraft.reasoning, fastMode: aiDraft.fastMode, execution: aiDraft.execution,
    } : null : aiDraft[scope];
    return <div data-slot="control-group" className="flex basis-full flex-wrap items-end gap-y-4">
      {controls?.inlineAfterModel}
      {profile ? <AiExecutionSettingsFields idPrefix={`ai-${scope}-inline`} profile={profile} inheritsDefaults={scope !== "default"}
        disabled={aiLoading || aiSavingScopes.includes(scope)}
        onValidityChange={(valid) => setExecutionValidity((current) => current[scope] === valid ? current : { ...current, [scope]: valid })}
        onChange={(next) => {
          if (scope === "default") setAiDraft((current) => ({ ...current, execution: next.execution }));
          else updateAiProfile(scope, next);
        }} /> : null}
      {scope === "default" || profile ? renderRetries(scope, false, true) : null}
      {scope === "default" ? <div data-slot="control-group" className="flex basis-full flex-wrap items-start gap-y-4">
        <div data-slot="control-field" className="grid min-w-0 max-w-full gap-2.5">
          <Label id="voice-provider-label">{t("settings.voice.select")}</Label>
          <Select value={aiDraft.voiceProviderInstanceId ?? "__none__"} onValueChange={(value) => updateAiSetting("voiceProviderInstanceId", value === "__none__" ? null : value)} disabled={aiLoading || aiSavingScopes.includes("default")}>
            <SelectTrigger id="voice-provider" aria-labelledby="voice-provider-label" className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="__none__">{t("settings.voice.notSelected")}</SelectItem>{voiceProviders.map((provider) => <SelectItem key={provider.id} value={provider.id}>{provider.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div data-slot="control-field" data-menu-align="end" className="grid min-w-0 max-w-full gap-2.5">
          <Label id="microphone-label">{t("settings.microphone.label")}</Label>
          <Select value={aiDraft.microphoneDeviceId ?? "__default__"} onValueChange={(value) => updateAiSetting("microphoneDeviceId", value === "__default__" ? null : value)} disabled={aiLoading || aiSavingScopes.includes("default")}>
            <SelectTrigger id="microphone" aria-labelledby="microphone-label" aria-busy={microphoneLoading} className="h-9">
              <SelectValue />
              {microphoneLoading ? <Loader2 aria-hidden="true" className="ml-auto size-4 shrink-0 animate-spin text-muted-foreground" /> : null}
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">{t("settings.microphone.systemDefault")}</SelectItem>
              {microphoneInventoryReady && aiDraft.microphoneDeviceId && !microphones.some((device) => device.deviceId === aiDraft.microphoneDeviceId) ? <SelectItem value={aiDraft.microphoneDeviceId}>{t("settings.microphone.unavailable")}</SelectItem> : null}
              {microphones.map((device, index) => <SelectItem key={device.deviceId} value={device.deviceId}>{device.label.trim() || t("settings.microphone.device", { number: index + 1 })}</SelectItem>)}
            </SelectContent>
          </Select>
          {microphoneLoading ? <span role="status" aria-live="polite" className="sr-only">{t("settings.microphone.loading")}</span> : null}
          {microphoneError ? <Alert variant="destructive" className="mt-2 p-3">
            <AlertDescription className="flex flex-col gap-2 text-xs">
              <span>{t(microphoneError)}</span>
              {microphoneShowSettingsAction ? <Button type="button" variant="outline" size="sm" data-action-size="inline" onClick={() => {
                void openNativeMicrophoneSettings().then((opened) => {
                  if (!opened) setMicrophoneError("settings.microphone.openSettingsFailed");
                });
              }}>{t("settings.microphone.openSettings")}</Button> : null}
            </AlertDescription>
          </Alert> : null}
        </div>
      </div> : null}
      {controls?.inlineFields}
    </div>;
  }

  function renderActionModelSettings(action: AiActivity) {
    return <div className="flex flex-wrap items-start gap-4">
      <AiOverrideEditor
        showAdvanced={false}
        idPrefix={AI_ACTION_PREFIXES[action]}
        profile={aiDraft[action]}
        providers={aiData.providers}
        inheritedLabel={t("settings.ai.inheritDefault")}
        providerLabel={t("settings.ai.provider")}
        modelLabel={t("settings.ai.model")}
        reasoningLabel={t("settings.ai.reasoning")}
        noModelsLabel={t("settings.ai.noModels")}
        unavailableLabel={t("settings.ai.unavailableSuffix")}
        onChange={(profile) => updateAiProfile(action, profile)}
        disabled={aiLoading || aiSavingScopes.includes(action)}
        fieldErrors={{ provider: aiFieldMessage(action, "provider"), model: aiFieldMessage(action, "model") }}
        fieldWarnings={aiFieldWarnings(action)}
      />
      {renderAiStatus(action)}
    </div>;
  }

  useEffect(() => {
    if (section === "ai" && focusActivity === "token-burner" && !loading) {
      document.getElementById("ai-token-burner-action")?.scrollIntoView?.({ block: "center" });
    }
  }, [section, focusActivity, loading]);

  function openOpenAiCompatibleDialog(provider?: AiProvider) {
    setEditingOpenAiId(provider?.instanceId ?? undefined);
    setEditingOpenAiHasToken(Boolean(provider && provider.status !== "not_authenticated"));
    setOpenAiForm({
      baseUrl: provider?.baseUrl ?? "",
      alias: provider?.name === "OpenAI-compatible API" ? "" : provider?.name ?? "",
      token: "",
      allowInsecureTls: provider?.allowInsecureTls ?? false,
    });
    setOpenAiError(null);
    setOpenAiDialogOpen(true);
  }

  async function handleSaveVoiceProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setVoiceBusy(true); setVoiceError(null);
    try {
      const saved = await addVoiceProvider({ kind: voiceKind, ...(voiceKind === "openai-compatible" ? { baseUrl: voiceBaseUrl, model: voiceModel } : {}), apiKey: voiceApiKey });
      setAiData(saved);
      setAiDraft((current) => rebaseAiDraft(current, aiData.settings, saved.settings));
      emitAppEvent(APP_EVENT.aiSettingsChanged, saved);
      setVoiceApiKey(""); setVoiceBaseUrl(""); setVoiceModel(""); setVoiceDialogOpen(false);
    } catch {
      setVoiceError(t("settings.voice.saveError"));
    } finally { setVoiceApiKey(""); setVoiceBusy(false); }
  }

  async function handleSaveOpenAiCompatible(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const baseUrl = openAiForm.baseUrl.trim();
    if (!baseUrl) {
      setOpenAiError(t("settings.error.apiUrlRequired"));
      return;
    }
    if (!isAllowedOpenAiUrl(baseUrl)) {
      setOpenAiError(t("settings.error.apiUrlInvalid"));
      return;
    }
    if ((!editingOpenAiId || !editingOpenAiHasToken) && !openAiForm.token) {
      setOpenAiError(t("settings.error.tokenRequired"));
      return;
    }

    setOpenAiSaving(true);
    setOpenAiError(null);
    try {
      const saved = await saveOpenAiCompatibleProvider({
        ...(editingOpenAiId ? { id: editingOpenAiId } : {}),
        baseUrl,
        alias: openAiForm.alias.trim(),
        token: openAiForm.token,
        allowInsecureTls: openAiForm.allowInsecureTls,
      });
      setAiData(saved);
      setAiDraft((current) => rebaseAiDraft(current, aiData.settings, saved.settings));
      setSelectedAiGroup("api");
      emitAppEvent(APP_EVENT.aiSettingsChanged, saved);
      setOpenAiForm((current) => ({ ...current, token: "" }));
      setOpenAiDialogOpen(false);
    } catch (saveError) {
      setOpenAiError(t("settings.error.configureOpenAi", { error: errorMessage(saveError, t("common.unknownError")) }));
    } finally {
      setOpenAiSaving(false);
    }
  }

  function updateAiSetting<K extends keyof AiSettings>(field: K, value: AiSettings[K]) {
    setAiDraft((current) => ({ ...current, [field]: value }));
    setAiStatusScope(field === "reviewArbiter" || field === "reviewArbitration" ? "reviewArbiter" : field === "taskCreation" || field === "pullRequestReview" || field === "tokenBurner" || field === "sprintSummary" ? field : "default");
    setAiError(null);
    setAiFieldError(null);
  }

  function updateAiProfile(field: AiActivity | "reviewArbiter", profile: AiSettingsProfile | null) {
    setAiDraft((current) => ({
      ...current,
      [field]: profile,
      retries: {
        ...current.retries,
        actions: { ...current.retries.actions, [field]: profile ? current.retries.actions[field] ?? current.retries.default : null },
      },
    }));
    setAiStatusScope(field);
    setAiError(null);
    setAiFieldError(null);
  }

  function updateAiProvider(value: string) {
    const provider = value === "__none__"
      ? null
      : aiData.providers.find((candidate) => (candidate.instanceId ?? candidate.id) === value) ?? null;
    setAiDraft((current) => {
      const next: AiSettings = {
        ...current,
        provider: provider?.id ?? null,
        model: modelForAiProvider(provider, current.model),
      };
      if (provider?.instanceId) next.providerInstanceId = provider.instanceId;
      else delete next.providerInstanceId;
      return next;
    });
    setAiStatusScope("default");
    setAiError(null);
    setAiFieldError(null);
  }

  function aiFieldMessage(scope: AiSettingsScope, field: "provider" | "model") {
    return aiFieldError?.scope === scope && aiFieldError.field === field
      ? t(field === "model" ? "settings.ai.modelInvalid" : "settings.ai.providerInvalid")
      : undefined;
  }

  function aiFieldWarnings(scope: AiSettingsScope): Partial<Record<"provider" | "model", string>> {
    if (aiFieldError?.scope === scope || aiLoading || aiSavingScopes.includes(scope)) return {};
    const profile = scope === "taskCreation" ? aiDraft.taskCreation
      : scope === "reviewArbiter" ? aiDraft.reviewArbiter
      : scope === "pullRequestReview" ? aiDraft.pullRequestReview
        : scope === "tokenBurner" ? aiDraft.tokenBurner
          : scope === "sprintSummary" ? aiDraft.sprintSummary : null;
    const statusProvider = scope === "default" ? selectedAiProvider : aiData.providers.find((candidate) => candidate.id === profile?.provider
      && (candidate.id !== "openai-compatible" || (candidate.instanceId ?? "legacy") === (profile?.providerInstanceId ?? "legacy")));
    const showReadiness = scope === "default"
      ? Boolean(aiDraft.provider && !aiReady)
      : Boolean(profile && !aiProviderReady(statusProvider, profile.model));
    if ((aiError && aiStatusScope === scope) || !showReadiness) return {};
    return statusProvider?.available && statusProvider.status === "connected"
      ? { model: t("settings.ai.noModelSelected") }
      : { provider: aiProviderMessage(statusProvider, t) ?? t("settings.ai.notConnected") };
  }

  function renderAiStatus(scope: AiSettingsScope) {
    if (aiFieldError?.scope === scope || aiStatusScope !== scope || !aiError) return null;
    return <div className="text-sm text-destructive" aria-live="polite">{aiError}</div>;
  }

  async function handleAddAiProvider(provider: AiCliProviderId) {
    if (addingAi) return;
    setAddingAiProvider(provider);
    setSelectedAiGroup("cli");
    setCliAddError(null);
    try {
      const saved = await addAiCliProvider(provider);
      setAiData(saved);
      setSelectedAiGroup("cli");
      emitAppEvent(APP_EVENT.aiSettingsChanged, saved);
    } catch (addError) {
      setCliAddError(t("settings.aiProviders.addError", { error: errorMessage(addError, t("common.unknownError")) }));
    } finally {
      setAddingAiProvider(null);
    }
  }

  function handleCliMenuOpenChange(open: boolean) {
    setAddAiMenuOpen(open);
    if (open) {
      setCliAddError(null);
      setCliInspections({});
    } else {
      for (const { id } of CLI_PROVIDER_OPTIONS) {
        cliInspectionRevisionRef.current[id] = (cliInspectionRevisionRef.current[id] ?? 0) + 1;
      }
    }
  }

  async function handleDeleteAiProvider() {
    if (!deletingAiProvider) return;
    setAiDeleting(true);
    setAiDeleteError(null);
    aiSaveRevisionRef.current += 1;
    try {
      const saved = await deleteAiProvider(deletingAiProvider.id, deletingAiProvider.instanceId);
      setAiData(saved);
      setAiDraft((current) => rebaseAiDraft(current, aiData.settings, saved.settings));
      emitAppEvent(APP_EVENT.aiSettingsChanged, saved);
      setDeletingAiProvider(null);
    } catch (deleteError) {
      setAiDeleteError(t("settings.aiProviders.deleteError", { error: errorMessage(deleteError, t("common.unknownError")) }));
    } finally {
      setAiDeleting(false);
    }
  }

  async function saveConcurrency(candidate: AiProvider, limit: number) {
    const key = candidate.instanceId ?? candidate.id;
    await runLimitSave(key, async () => {
      setConcurrencyErrors((current) => ({ ...current, [key]: false }));
      if (limit === (candidate.maxConcurrentRequests ?? DEFAULT_MAX_CONCURRENT_REQUESTS)) return;
      try {
        await saveAiProviderConcurrency(candidate, limit);
      } catch {
        setConcurrencyErrors((current) => ({ ...current, [key]: true }));
      }
    });
  }

  async function handleRefreshAiProvider(candidate: AiProvider) {
    await runAiProviderRefresh(candidate.instanceId ?? candidate.id, async () => {
      setAiProviderRefreshError(null);
      try {
        await refreshAiProvider(candidate);
      } catch (refreshError) {
        setAiProviderRefreshError(t("settings.aiProviders.refreshError", { provider: candidate.name, error: errorMessage(refreshError, t("common.unknownError")) }));
      }
    });
  }

  function updateAiReasoning(value: string) {
    updateAiSetting("reasoning", value as AiReasoning);
  }

  function updateForm(field: keyof IntegrationForm, value: string | boolean) {
    if (!selectedKind) return;
    setForms((current) => ({
      ...current,
      [selectedKind]: { ...current[selectedKind], [field]: value },
    }));
  }

  function applySavedIntegration(kind: IntegrationKind, savedIntegration: IntegrationRedacted) {
    setIntegrations((current) => replaceIntegration(current, savedIntegration));
    setForms((current) => ({
      ...current,
      [kind]: {
        ...current[kind],
        baseUrl: savedIntegration.baseUrl,
        secret: "",
      },
    }));
    setSelectedKind(null);
    emitAppEvent(APP_EVENT.integrationsChanged);
  }

  async function handleHealthCheck(kind: IntegrationKind) {
    const integration = integrations.find((candidate) => candidate.kind === kind);
    const provider = PROVIDERS.find((candidate) => candidate.kind === kind);
    if (!integration || !provider) return;

    await runHealthCheck(kind, async () => {
      setError(null);
      try {
        const refreshed = await refreshIntegrationHealth({ id: integration.id });
        setIntegrations((current) => replaceIntegration(current, refreshed));
        emitAppEvent(APP_EVENT.integrationsChanged);
        if (refreshed.healthStatus === "unavailable") {
          setHealthCheckConfirmations((current) => [...current, {
            kind,
            provider,
            health: {
              status: "unavailable",
              message: refreshed.healthError,
              details: refreshed.healthDetails,
            },
          }]);
        }
      } catch (error) {
        setError(t("settings.error.checkHealth", { provider: provider.label, error: errorMessage(error, t("common.unknownError")) }));
      }
    });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedKind || !provider || !form) return;
    const kind = selectedKind;
    const activeForm = form;
    const activeProvider = provider;
    if (!activeForm.baseUrl.trim()) {
      setError(t("settings.error.baseUrlRequired"));
      return;
    }
    if (!mockMode && !activeForm.baseUrl.trim().startsWith("https://")) {
      setError(t("settings.error.baseUrlHttps"));
      return;
    }
    if (!mockMode && !selectedIntegration && !activeForm.secret.trim()) {
      setError(t("settings.error.personalTokenRequired"));
      return;
    }

    setAction("save");
    setActionKind(kind);
    setError(null);
    const input: IntegrationSaveInput = {
      ...(selectedIntegration ? { id: selectedIntegration.id } : {}),
      kind,
      baseUrl: activeForm.baseUrl,
      allowInsecureTls: activeForm.allowInsecureTls,
      ...(activeForm.secret ? { secret: activeForm.secret } : {}),
    };

    try {
      let result = await saveIntegration(input);
      if (result.status === "requiresConfirmation") {
        setSelectedKind(null);
        setHealthConfirmation({
          kind,
          provider: activeProvider,
          health: result.health,
          saveInput: input,
        });
        return;
      }
      if (result.status !== "saved") {
        throw new Error("Integration health confirmation was not completed.");
      }
      applySavedIntegration(kind, result.integration);
    } catch (error) {
      setError(t("settings.error.saveIntegration", { provider: activeProvider.label, error: errorMessage(error, t("common.unknownError")) }));
    } finally {
      setAction(null);
      setActionKind(null);
    }
  }

  function closeHealthConfirmation() {
    if (!healthConfirmation) return;
    const shouldReopenForm = healthConfirmation.saveInput !== undefined;
    const kind = healthConfirmation.kind;
    setHealthConfirmation(null);
    if (shouldReopenForm) setSelectedKind(kind);
  }

  async function handleHealthConfirmationSave() {
    if (!healthConfirmation?.saveInput) return;
    const { kind, provider, saveInput } = healthConfirmation;
    setAction("save");
    setActionKind(kind);
    setError(null);
    try {
      const result = await saveIntegration({ ...saveInput, allowUnavailable: true });
      if (result.status !== "saved") {
        throw new Error("Integration health confirmation was not completed.");
      }
      applySavedIntegration(kind, result.integration);
      setHealthConfirmation(null);
    } catch (error) {
      setHealthConfirmation(null);
      setSelectedKind(kind);
      setError(t("settings.error.saveIntegration", { provider: provider.label, error: errorMessage(error, t("common.unknownError")) }));
    } finally {
      setAction(null);
      setActionKind(null);
    }
  }

  async function handleDelete() {
    if (!deletingIntegrationKind || !integrationToDelete || !deletingIntegrationProvider) return;
    const kind = deletingIntegrationKind;
    const integrationId = integrationToDelete.id;

    setAction("delete");
    setActionKind(kind);
    setIntegrationDeleteError(null);
    try {
      await deleteIntegration({ id: integrationId });
      setIntegrations((current) =>
        current.filter((integration) => integration.id !== integrationId),
      );
      setForms((current) => ({ ...current, [kind]: emptyForm() }));
      setDeletingIntegrationKind(null);
      emitAppEvent(APP_EVENT.integrationsChanged);
    } catch (deleteError) {
      setIntegrationDeleteError(t("settings.error.deleteIntegration", { provider: deletingIntegrationProvider.label, error: errorMessage(deleteError, t("common.unknownError")) }));
    } finally {
      setAction(null);
      setActionKind(null);
    }
  }

  return (
    <main className="space-y-6" aria-labelledby="settings-title">
      {section !== "projects" || loading ? (
        <PageHeader
          title={section === "general" ? t("nav.general") : section === "ai" ? t("nav.aiSettings") : section === "projects" ? t("nav.teamSettings") : t("nav.dataIntegrations")}
          titleId="settings-title"
          description={section === "integrations"
              ? t("settings.data.description")
              : section === "projects"
                ? t("settings.projects.description")
                : undefined}
          actions={section === "integrations" ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <CreateButton type="button" variant="ghost" label={t("common.add")} aria-label={t("settings.data.add")} title={t("settings.data.add")} disabled={loading || availableIntegrationProviders.length === 0} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {availableIntegrationProviders.map((candidate) => (
                  <DropdownMenuItem key={candidate.kind} className={ADD_MENU_ITEM_CLASS} onSelect={() => { setSelectedKind(candidate.kind); setError(null); }}>
                    {candidate.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined}
                />
      ) : null}

      {section !== "general" && section !== "ai" && loading ? (
        <Alert role="status" aria-live="polite">
          <AlertDescription>{t("settings.loading")}</AlertDescription>
        </Alert>
      ) : null}
      {section !== "general" && error && selectedKind === null ? (
        <Alert variant="destructive" role="alert" aria-live="assertive">
          <AlertDescription>
            <p>{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => setRetry((current) => current + 1)}
            >
              {t("settings.retryLoading")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {section === "general" ? <GeneralSettingsPage /> : null}

      {section === "ai" ? (
        <div className="space-y-8">
          <section aria-labelledby="ai-providers-title">
            <Card aria-label={t("settings.aiProviders.aria")} className="min-w-0">
              <CardHeader variant="section" className="flex-row flex-wrap items-center gap-3 space-y-0 py-2">
                <div className="min-w-[16rem] flex-1">
                  <h2 id="ai-providers-title" className="text-sm font-semibold leading-tight">{t("settings.aiProviders.title")}</h2>
                </div>
                <div data-menu-align="end" className="ml-auto flex shrink-0 items-center gap-1.5">
                <Select value={selectedAiGroup} onValueChange={(value) => setSelectedAiGroup(value as "cli" | "api" | "voice")}>
                  <SelectTrigger aria-label={t("settings.aiProviders.groups")} className="h-9 shrink-0"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cli">{t("settings.aiProviders.cliGroup")}</SelectItem>
                    <SelectItem value="api">{t("settings.aiProviders.apiGroup")}</SelectItem>
                    <SelectItem value="voice">{t("settings.aiProviders.voiceGroup")}</SelectItem>
                  </SelectContent>
                </Select>
                {selectedAiGroup === "cli" ? (
                  <DropdownMenu open={addAiMenuOpen} onOpenChange={handleCliMenuOpenChange}>
                    <DropdownMenuTrigger asChild>
                      <CreateButton iconOnly type="button" variant="ghost" className="size-9" aria-label={t("settings.aiProviders.addCli")} title={t("settings.aiProviders.addCli")} disabled={allCliAdded || addingAi} />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-max min-w-0">
                      {cliMenuOptions.map(({ id, name, ready, reason, checking }) => (
                        <div key={id} className="flex items-center gap-1">
                          <Hint content={ready ? undefined : reason ?? undefined}><div className="min-w-0 flex-1">
                            <DropdownMenuItem
                              className={cn(ADD_MENU_ITEM_CLASS, "min-w-0 flex-1", !ready && "cursor-help text-muted-foreground")}
                              aria-label={reason && !ready ? `${name}: ${reason}` : name}
                              disabled={!ready || addingAi}
                              onSelect={() => void handleAddAiProvider(id)}
                            >
                              {name}
                            </DropdownMenuItem>
                          </div></Hint>
                          <DropdownMenuItem className="size-7 shrink-0 justify-center p-0 [&_svg]:!size-3.5" aria-label={`${t("settings.aiProviders.retryCheck")}: ${name}`} title={`${t("settings.aiProviders.retryCheck")}: ${name}`} disabled={checking || addingAi} onSelect={(event) => { event.preventDefault(); void checkCliProvider(id); }}>
                            {checking ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                          </DropdownMenuItem>
                        </div>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : selectedAiGroup === "api" ? (
                  <CreateButton iconOnly type="button" variant="ghost" className="size-9" aria-label={t("settings.aiProviders.addApi")} title={t("settings.aiProviders.addApi")} onClick={() => openOpenAiCompatibleDialog()} />
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><CreateButton iconOnly type="button" variant="ghost" className="size-9" aria-label={t("settings.voice.add")} title={t("settings.voice.add")} /></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-max min-w-0">
                      {(["gpt-transcribe", "openai-compatible"] as const).map((kind) => <DropdownMenuItem key={kind} onSelect={() => { setVoiceKind(kind); setVoiceError(null); setVoiceApiKey(""); setVoiceBaseUrl(""); setVoiceModel(""); setVoiceDialogOpen(true); }}>{t(kind === "gpt-transcribe" ? "settings.voice.gpt" : "settings.voice.compatible")}</DropdownMenuItem>)}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                </div>
              </CardHeader>
                <CardContent className="px-4 pb-0 pt-0">
                  {selectedAiGroup === "voice" ? (voiceProviders.length === 0 ? <p className="flex items-center py-3 text-sm text-muted-foreground">{t("settings.voice.empty")}</p> : voiceProviders.map((provider, index) => <Fragment key={provider.id}><div role="group" className="flex min-h-14 items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="text-[13.5px]">{provider.name}</p><p className="text-xs text-muted-foreground">{provider.baseUrl} · {provider.model}</p></div><div data-action-size="normal"><Button type="button" size="icon" variant="ghost" actionTone="delete" className="size-7 [&_svg]:!size-4" aria-label={`${t("settings.voice.delete")}: ${provider.name}`} title={t("common.delete")} disabled={voiceBusy} onClick={async () => { setVoiceBusy(true); try { const saved = await deleteVoiceProvider(provider.id); setAiData(saved); setAiDraft((current) => rebaseAiDraft(current, aiData.settings, saved.settings)); emitAppEvent(APP_EVENT.aiSettingsChanged, saved); } catch (error) { setVoiceError(errorMessage(error, t("settings.voice.saveError"))); } finally { setVoiceBusy(false); } }}><Trash2 aria-hidden="true" /></Button></div></div>{index < voiceProviders.length - 1 ? <Separator /> : null}</Fragment>)) : aiData.providers.length === 0 && !loading && !pendingCliProvider ? (
                    <div role="status" aria-labelledby="ai-providers-empty-title" className="flex min-h-14 items-center gap-3 py-2">
                      <div className="min-w-0 flex-1">
                        <h4 id="ai-providers-empty-title" className="text-[15px] font-medium">{t("settings.aiProviders.empty")}</h4>
                        <p className="text-[13px] text-muted-foreground">{t("settings.aiProviders.emptyDescription")}</p>
                      </div>
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true"><Sparkles className="size-4" /></span>
                    </div>
                  ) : visibleAiProviders.length === 0 && !pendingCliProvider ? (
                    <p className="flex items-center py-3 text-sm text-muted-foreground">{t(selectedAiGroup === "cli" ? "settings.aiProviders.emptyCli" : "settings.aiProviders.emptyApi")}</p>
                  ) : (
                    <Table aria-label={t("settings.aiProviders.aria")} className="text-[13px]">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead scope="col" className="h-10 w-full min-w-32 px-1">{t("settings.aiProviders.provider")}</TableHead>
                          <TableHead scope="col" className="h-10 px-2">
                            <div className="flex items-center gap-1 whitespace-nowrap">
                              {t("settings.ai.maxConcurrentRequests")}
                              <InfoPopover label={t("settings.ai.concurrencyHelp")} title={t("settings.ai.maxConcurrentRequests")}>
                                <p>{t("settings.ai.maxConcurrentRequestsDescription", { count: DEFAULT_MAX_CONCURRENT_REQUESTS })}</p>
                              </InfoPopover>
                            </div>
                          </TableHead>
                          <TableHead scope="col" className="h-10 px-2">{t("settings.aiProviders.status")}</TableHead>
                          <TableHead scope="col" className="h-10 px-1">{t("settings.aiProviders.actions")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleAiProviders.map((candidate) => {
                          const key = candidate.instanceId ?? candidate.id;
                          const fieldId = `ai-concurrency-${key}`;
                          const busy = refreshingAiProviders.has(key) || savingLimits.has(key);
                          return <TableRow key={key} aria-label={candidate.name} className="hover:bg-transparent">
                            <TableCell className="max-w-0 px-1 py-2">
                              <p className="truncate text-[13.5px]">{candidate.name}</p>
                              {candidate.baseUrl || aiProviderVersion(candidate) || candidate.message ? (
                                <Hint content={candidate.baseUrl ?? aiProviderMessage(candidate, t) ?? aiProviderVersion(candidate)}><p className="truncate text-xs text-muted-foreground">
                                  {candidate.baseUrl ?? aiProviderMessage(candidate, t) ?? aiProviderVersion(candidate)}
                                </p></Hint>
                              ) : null}
                            </TableCell>
                            <TableCell className="px-2 py-2">
                              <div className="flex items-center gap-2" aria-busy={savingLimits.has(key)}>
                                <Label id={`${fieldId}-label`} htmlFor={fieldId} alignment="inline" className="sr-only">
                                  {t("settings.ai.maxConcurrentRequests")} ({candidate.name})
                                </Label>
                                <ManualNumberField id={fieldId} size="compact" minVisibleDigits={2} min={1} max={16} commitOnBlur
                                  label={t("settings.ai.maxConcurrentRequests")} labelledBy={`${fieldId}-label`}
                                  value={candidate.maxConcurrentRequests ?? DEFAULT_MAX_CONCURRENT_REQUESTS}
                                  disabled={busy || deletingAiProvider?.instanceId === key || deletingAiProvider?.id === key || editingOpenAiId === key && openAiSaving}
                                  errors={{ required: t("settings.ai.concurrencyRange"), number: t("settings.ai.concurrencyRange"), range: t("settings.ai.concurrencyRange") }}
                                  onChange={(value) => void saveConcurrency(candidate, value)} />
                                {savingLimits.has(key) ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                              </div>
                              {concurrencyErrors[key] ? <p role="alert" className="mt-1 max-w-40 text-xs text-destructive">{t("settings.ai.concurrencySaveError")}</p> : null}
                            </TableCell>
                            <TableCell className="px-2 py-2">
                              <Hint content={aiProviderMessage(candidate, t)}><span className="flex items-center whitespace-nowrap gap-1.5 text-[13px] text-muted-foreground [&_svg]:size-[18px]">
                                {aiStatusIcon(candidate.status)}
                                {t(AI_STATUS_LABEL_KEYS[candidate.status])}
                              </span></Hint>
                            </TableCell>
                            <TableCell className="px-1 py-2">
                              <div data-action-size="normal" className="flex w-max items-center gap-1.5">
                                <Button type="button" size="icon" variant="ghost" className="size-7 [&_svg]:!size-4" aria-label={t("settings.aiProviders.refreshLabel", { provider: candidate.name })} title={t("common.refresh")} onClick={() => void handleRefreshAiProvider(candidate)} disabled={busy || openAiSaving || aiDeleting || aiSaving}>
                                  <RefreshCw className={cn(refreshingAiProviders.has(candidate.instanceId ?? candidate.id) && "animate-spin")} aria-hidden="true" />
                                </Button>
                                {candidate.id === "openai-compatible" ? (
                                  <Button type="button" size="icon" variant="ghost" actionTone="edit" className="size-7 [&_svg]:!size-4" aria-label={t("settings.aiProviders.editLabel", { provider: candidate.baseUrl ?? candidate.name })} title={t("common.edit")} onClick={() => openOpenAiCompatibleDialog(candidate)} disabled={busy || openAiSaving || aiDeleting || aiSaving}>
                                    <Pencil aria-hidden="true" />
                                  </Button>
                                ) : null}
                                <Button type="button" size="icon" variant="ghost" actionTone="delete" className="size-7 text-muted-foreground hover:bg-transparent hover:text-destructive [&_svg]:!size-4" aria-label={t("settings.aiProviders.deleteLabel", { provider: candidate.baseUrl ?? candidate.name })} title={t("common.delete")} onClick={() => { setAiDeleteError(null); setDeletingAiProvider(candidate); }} disabled={busy || openAiSaving || aiDeleting || aiSaving}>
                                  <Trash2 aria-hidden="true" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>;
                        })}
                        {pendingCliProvider ? (
                          <TableRow aria-label={pendingCliProvider.name} aria-busy="true" aria-disabled="true" className="text-muted-foreground hover:bg-transparent">
                            <TableCell className="max-w-0 truncate px-1 py-2 text-[13.5px]">{pendingCliProvider.name}</TableCell>
                            <TableCell />
                            <TableCell className="px-2 py-2">
                              <span role="status" className="flex items-center gap-1.5 whitespace-nowrap">
                                <Loader2 className="size-[18px] animate-spin" aria-hidden="true" />
                                {t("settings.aiProviders.adding")}
                              </span>
                            </TableCell>
                            <TableCell />
                          </TableRow>
                        ) : null}
                      </TableBody>
                    </Table>
                  )}
                  {aiProviderRefreshError ? <p role="alert" className="pb-3 text-sm text-destructive">{aiProviderRefreshError}</p> : null}
                  {cliAddError ? <p role="alert" className="pb-3 text-sm text-destructive">{cliAddError}</p> : null}
                  {voiceError ? <p role="alert" className="pb-3 text-sm text-destructive">{voiceError}</p> : null}
                </CardContent>
            </Card>
          </section>

          <ActionSettingsSection
            sectionChanged={(scope) => aiSectionChanged(aiDraft, aiData.settings, scope)
              || (scope === "pullRequestReview" && Boolean(aiDraft.reviewArbitration?.enabled) && !reviewCountValid)}
            sectionReady={sectionReady}
            onSaveSection={saveActionSection}
            onCancelSection={cancelActionSection}
            disabled={aiLoading || loading || aiDeleting || aiSaving}
            onSavingChange={handleInstructionsSaving}
            onLoadingChange={setInstructionsLoading}
            defaults={<div className="flex flex-col gap-4">
              <div data-slot="control-group" className="flex flex-wrap items-end gap-y-4">
                <div data-slot="control-field" className="grid min-w-0 max-w-full gap-2.5">
                  <Label id="ai-provider-label">{t("settings.ai.provider")}</Label>
                  <Select value={selectedAiProvider?.instanceId ?? aiDraft.provider ?? "__none__"} onValueChange={updateAiProvider} disabled={aiData === null || aiLoading || aiSavingScopes.includes("default")}>
                    <FieldValidationHint error={aiFieldMessage("default", "provider")} warning={aiFieldWarnings("default").provider}>
                      <SelectTrigger id="ai-provider" aria-labelledby="ai-provider-label" className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                    </FieldValidationHint>
                    <AiProviderSelectContent providers={aiData.providers} fallbackValue="__none__" fallbackLabel={t("settings.ai.notSelected")} />
                  </Select>
                </div>
                <div data-slot="control-field" className="grid min-w-0 max-w-full gap-2.5">
                  <Label id="ai-model-label">{t("settings.ai.model")}</Label>
                  <Select value={aiDraft.model} onValueChange={(value) => updateAiSetting("model", value)} disabled={!aiDraft.provider || !selectedAiProvider || aiSavingScopes.includes("default") || (selectedAiProvider.models.length === 0)}>
                    <FieldValidationHint error={aiFieldMessage("default", "model")} warning={aiFieldWarnings("default").model}>
                      <SelectTrigger id="ai-model" aria-labelledby="ai-model-label" className="h-9">
                        <SelectValue placeholder={t(selectedAiProvider?.models.length ? "settings.ai.selectModel" : "settings.ai.noModels")} />
                      </SelectTrigger>
                    </FieldValidationHint>
                    <SelectContent>
                      {(selectedAiProvider?.models ?? []).map((model) => <SelectItem key={model} value={model}>{model}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {aiDraft.provider === "codex-cli" ? <div data-slot="control-field" className="grid min-w-0 max-w-full gap-2.5">
                  <Label id="ai-reasoning-label">{t("settings.ai.reasoning")}</Label>
                  <Select value={aiDraft.reasoning} onValueChange={updateAiReasoning} disabled={!aiDraft.provider || aiSavingScopes.includes("default")}>
                    <SelectTrigger id="ai-reasoning" aria-labelledby="ai-reasoning-label" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {AI_REASONING_OPTIONS.map((reasoning) => <SelectItem key={reasoning} value={reasoning}>{reasoning}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div> : null}
                {aiDraft.provider === "codex-cli" ? <AiModeSelect id="ai-mode" fastMode={aiDraft.fastMode} onChange={(fastMode) => updateAiSetting("fastMode", fastMode)} disabled={!aiDraft.provider || aiSavingScopes.includes("default")} /> : null}
              </div>
              {renderAiStatus("default")}
            </div>}
            renderActionHeader={(scope) => scope === "pullRequestReview" ? <ReviewModeControl
              settings={aiDraft.reviewArbitration ?? DEFAULT_REVIEW_ARBITRATION}
              disabled={aiLoading || aiDeleting || aiSavingScopes.includes("pullRequestReview") || aiSavingScopes.includes("reviewArbiter")}
              onChange={(settings) => updateAiSetting("reviewArbitration", settings)} /> : null}
            renderHeaderActions={(scope, controls) => {
              const profile = scope === "default"
                ? aiDraft.provider ? { provider: aiDraft.provider, providerInstanceId: aiDraft.providerInstanceId, model: aiDraft.model, reasoning: aiDraft.reasoning, fastMode: aiDraft.fastMode, execution: aiDraft.execution } : null
                : aiDraft[scope];
              return <AiAdvancedSettingsDialog idPrefix={`ai-${scope}-advanced`} profile={profile} extras={advancedAiExtras(scope, controls)}
                inheritsDefaults={scope !== "default"} disabled={aiLoading || aiDeleting || aiSavingScopes.includes(scope)}
                onChange={(next) => {
                  if (scope !== "default") { updateAiProfile(scope, next); return; }
                  setAiDraft((current) => ({ ...current, ...(next ?? { provider: null, providerInstanceId: null, model: "" }) }));
                  setAiStatusScope("default"); setAiError(null); setAiFieldError(null);
                }}
                renderBasicSettings={(draft, onChange, help) => <AiOverrideEditor idPrefix={`ai-${scope}-advanced-basic`} providerHelp={help}
                  profile={draft} providers={aiData.providers}
                  inheritedLabel={t(scope === "default" ? "settings.ai.notSelected" : "settings.ai.inheritDefault")}
                  providerLabel={t("settings.ai.provider")} modelLabel={t("settings.ai.model")}
                  reasoningLabel={t("settings.ai.reasoning")} noModelsLabel={t("settings.ai.noModels")}
                  unavailableLabel={t("settings.ai.unavailableSuffix")} onChange={onChange}
                  disabled={aiLoading || aiDeleting || aiSavingScopes.includes(scope)} showAdvanced={false} rows />}
              />;
            }}
            renderModelSettings={renderActionModelSettings}
            renderInlineSettings={renderInlineAiSettings}
            renderActionLayout={(action, fields, arbiterControls) => action === "pullRequestReview" ?
              <ReviewArbitrationSettings settings={aiDraft.reviewArbitration ?? DEFAULT_REVIEW_ARBITRATION}
                profile={aiDraft.reviewArbiter} providers={aiData.providers}
                disabled={aiLoading || aiDeleting || aiSavingScopes.includes("reviewArbiter")}
                fieldErrors={{ provider: aiFieldMessage("reviewArbiter", "provider"), model: aiFieldMessage("reviewArbiter", "model") }}
                fieldWarnings={aiFieldWarnings("reviewArbiter")}
                onChange={(settings) => updateAiSetting("reviewArbitration", settings)}
                onProfileChange={(profile) => updateAiProfile("reviewArbiter", profile)}
                onReviewCountValidityChange={setReviewCountValid} reviewCountReset={reviewCountReset}
                arbiterStatus={renderAiStatus("reviewArbiter")} arbiterAdvanced={advancedAiExtras("reviewArbiter", arbiterControls)}>
                {fields}
              </ReviewArbitrationSettings> : fields}
            extraAction={renderActionModelSettings("tokenBurner")}
                      />

        <Dialog open={deletingAiProvider !== null} onOpenChange={(open) => { if (!open && !aiDeleting) setDeletingAiProvider(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("settings.aiProviders.delete")}</DialogTitle>
              <DialogDescription>{t("settings.aiProviders.deleteConfirmation", { provider: deletingAiProvider?.baseUrl ?? deletingAiProvider?.name ?? "" })}</DialogDescription>
            </DialogHeader>
            {aiDeleteError ? <DialogBody><Alert variant="destructive" role="alert"><AlertDescription>{aiDeleteError}</AlertDescription></Alert></DialogBody> : null}
            <DialogFooter>
              <Button data-dialog-cancel type="button" variant="outline" onClick={() => setDeletingAiProvider(null)} disabled={aiDeleting}>{t("settings.common.cancel")}</Button>
              <Button type="button" variant="destructive" onClick={() => void handleDeleteAiProvider()} disabled={aiDeleting}>{t("settings.aiProviders.delete")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={openAiDialogOpen}
          onOpenChange={(open) => {
            if (!open && !openAiSaving) {
              setOpenAiDialogOpen(false);
              setOpenAiError(null);
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("settings.openAi.title")}</DialogTitle>
              <DialogDescription>
                {t("settings.openAi.description")}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              {openAiError ? (
                <Alert variant="destructive" role="alert" aria-live="assertive" className="mb-4">
                  <AlertDescription>{openAiError}</AlertDescription>
                </Alert>
              ) : null}
              <form autoComplete="off"
                id="openai-compatible-settings-form"
                className="grid gap-4"
                onSubmit={handleSaveOpenAiCompatible}
                aria-busy={openAiSaving}
              >
                <div className="grid gap-2">
                  <Label htmlFor="openai-compatible-alias">{t("settings.openAi.alias")}</Label>
                  <Input
                    id="openai-compatible-alias"
                    name="alias"
                    value={openAiForm.alias}
                    onChange={(event) => setOpenAiForm((current) => ({ ...current, alias: event.target.value }))}
                    placeholder={t("settings.openAi.aliasPlaceholder")}
                    maxLength={80}
                    disabled={openAiSaving}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="openai-compatible-api-url">{t("settings.openAi.apiUrl")}</Label>
                  <Input
                    id="openai-compatible-api-url"
                    name="baseUrl"
                    type="url"
                    value={openAiForm.baseUrl}
                    onChange={(event) => setOpenAiForm((current) => ({ ...current, baseUrl: event.target.value }))}
                    placeholder="https://api.example.com/v1"
                    disabled={openAiSaving}
                    required
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="openai-compatible-token">{t("settings.openAi.token")}</Label>
                  <StoredSecretInput
                    id="openai-compatible-token"
                    hasStoredValue={editingOpenAiHasToken}
                    name="token"
                    type="password"
                    value={openAiForm.token}
                    autoComplete="new-password"
                    onChange={(event) => setOpenAiForm((current) => ({ ...current, token: event.target.value }))}
                    disabled={openAiSaving}
                    required={!editingOpenAiHasToken}
                  />
                  <p className="text-sm text-muted-foreground">
                    {t(editingOpenAiId ? editingOpenAiHasToken ? "settings.openAi.tokenSavedDescription" : "settings.openAi.tokenMissingDescription" : "settings.openAi.tokenDescription")}
                  </p>
                </div>
                <label className="flex items-start gap-3 text-sm">
                  <input
                    id="openai-compatible-allow-insecure-tls"
                    name="allowInsecureTls"
                    type="checkbox"
                    checked={openAiForm.allowInsecureTls}
                    onChange={(event) => setOpenAiForm((current) => ({ ...current, allowInsecureTls: event.target.checked }))}
                    disabled={openAiSaving}
                    className="mt-1 size-4 accent-primary"
                  />
                  <span>
                    <span className="font-medium">{t("settings.openAi.allowInsecureTls")}</span>
                    <span className="block text-muted-foreground">
                      {t("settings.openAi.allowInsecureTlsDescription")}
                    </span>
                  </span>
                </label>
              </form>
            </DialogBody>
            <DialogFooter>
              <Button data-dialog-cancel
                type="button"
                variant="outline"
                onClick={() => setOpenAiDialogOpen(false)}
                disabled={openAiSaving}
              >
                {t("settings.common.cancel")}
              </Button>
              <Button type="submit" form="openai-compatible-settings-form" actionTone="edit" disabled={openAiSaving}>
                {openAiSaving ? t("settings.common.checking") : t("settings.common.save")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={voiceDialogOpen} onOpenChange={(open) => { if (!voiceBusy) { setVoiceDialogOpen(open); if (!open) { setVoiceApiKey(""); setVoiceError(null); } } }}>
          <DialogContent>
            <DialogHeader><DialogTitle>{voiceKind === "gpt-transcribe" ? t("settings.voice.gpt") : t("settings.voice.compatible")}</DialogTitle><DialogDescription>{t("settings.voice.title")}</DialogDescription></DialogHeader>
            <DialogBody>
              {voiceError ? <Alert variant="destructive" role="alert"><AlertDescription>{voiceError}</AlertDescription></Alert> : null}
              <form id="voice-provider-form" data-subform onSubmit={handleSaveVoiceProvider}>
                <FieldGroup className="gap-4">
                  {voiceKind === "openai-compatible" ? <>
                    <Field>
                      <FieldLabel htmlFor="voice-base-url">{t("settings.voice.baseUrl")}</FieldLabel>
                      <Input id="voice-base-url" type="url" value={voiceBaseUrl} onChange={(event) => setVoiceBaseUrl(event.target.value)} required />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="voice-model">{t("settings.voice.model")}</FieldLabel>
                      <Input id="voice-model" value={voiceModel} onChange={(event) => setVoiceModel(event.target.value)} required />
                    </Field>
                  </> : null}
                  <Field>
                    <FieldLabel htmlFor="voice-api-key">{t("settings.voice.apiKey")}</FieldLabel>
                    <Input id="voice-api-key" type="password" autoComplete="new-password" value={voiceApiKey} onChange={(event) => setVoiceApiKey(event.target.value)} required={voiceKind === "gpt-transcribe"} />
                  </Field>
                </FieldGroup>
              </form>
            </DialogBody>
            <DialogFooter><Button data-dialog-cancel type="button" variant="outline" onClick={() => { setVoiceDialogOpen(false); setVoiceApiKey(""); }}>{t("settings.common.cancel")}</Button><Button type="submit" form="voice-provider-form" disabled={voiceBusy}>{voiceBusy ? t("settings.common.checking") : t("settings.common.save")}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      ) : null}

      {section === "integrations" ? (
        <>
        <section className="space-y-4" aria-label={t("settings.data.title")}>
        <div aria-label={t("settings.data.aria")} className="flex w-full flex-col gap-3">
          {!loading && integrations.length === 0 ? (
            <Card className="w-full">
              <CardContent className="flex items-center px-4 py-3 text-sm text-muted-foreground">{t("settings.data.empty")}</CardContent>
            </Card>
          ) : null}
          {PROVIDERS.filter((candidate) => integrations.some((integration) => integration.kind === candidate.kind)).map((candidate) => {
            const integration = integrations.find((item) => item.kind === candidate.kind);
            const selected = selectedKind === candidate.kind;
            const healthStatus = integration ? healthStatusFor(integration) : "unknown";
            return (
              <Card
                key={candidate.kind}
                role="group"
                aria-label={`${candidate.label} integration`}
                className={cn(
                  "w-full transition-colors",
                  selected && "border-primary",
                )}
              >
                <CardHeader data-action-size="normal" className="flex-row items-center justify-between space-y-0 gap-4 px-4 pb-4 pt-3.5">
                  <div className="grid min-w-0 flex-1 gap-1.5">
                    <p className="text-base font-semibold leading-tight">{candidate.label}</p>
                    <CardDescription className="leading-snug">
                      {t(candidate.descriptionKey)}
                    </CardDescription>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
                    <div className="flex min-w-0 flex-col items-end gap-0.5">
                      <span className="flex items-center gap-1.5">
                        {healthStatus === "working" ? (
                          <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
                        ) : healthStatus === "unavailable" ? (
                          <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
                        ) : (
                          <CircleHelp className="size-4 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span>{t(HEALTH_LABEL_KEYS[healthStatus])}</span>
                      </span>
                      {integration && healthStatus === "working" && integration.accountDisplayName ? (
                        <span className="text-xs text-muted-foreground">
                          {t("settings.health.connectedAs", { account: integration.accountDisplayName })}
                        </span>
                      ) : null}
                    </div>
                    {integration ? (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={t("settings.health.refresh", { provider: candidate.label })}
                          title={t("common.refresh")}
                          disabled={healthCheckKinds.has(candidate.kind) || actionKind === candidate.kind}
                          onClick={() => void handleHealthCheck(candidate.kind)}
                        >
                          <RefreshCw className={cn(healthCheckKinds.has(candidate.kind) && "animate-spin")} aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          actionTone="edit"
                          className="size-8 [&_svg]:size-[18px]"
                          aria-label={t("settings.integration.editLabel", { provider: candidate.label })}
                          title={t("common.edit")}
                          disabled={healthCheckKinds.has(candidate.kind) || actionKind === candidate.kind}
                          onClick={() => { setSelectedKind(candidate.kind); setError(null); }}
                        >
                          <Pencil aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          actionTone="delete"
                          className="size-8 text-muted-foreground hover:bg-transparent hover:text-destructive [&_svg]:size-[18px]"
                          aria-label={t("settings.integration.deleteLabel", { provider: candidate.label })}
                          title={t("common.delete")}
                          disabled={healthCheckKinds.has(candidate.kind) || actionKind === candidate.kind}
                          onClick={() => { setIntegrationDeleteError(null); setDeletingIntegrationKind(candidate.kind); }}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </CardHeader>
              </Card>
            );
          })}
        </div>

        <Dialog
          open={selectedKind !== null}
          onOpenChange={(open) => {
            if (!open && action === null) setSelectedKind(null);
          }}
        >
          {provider && form ? (
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("settings.integration.title", { provider: provider.label })}</DialogTitle>
                <DialogDescription>
                  {selectedIntegration
                    ? t("settings.integration.tokenConfigured")
                    : t("settings.integration.tokenWriteOnly")}
                  {" "}{t("settings.integration.tokenCleared")}
                </DialogDescription>
              </DialogHeader>
              <DialogBody>
                {error ? (
                  <Alert variant="destructive" role="alert" aria-live="assertive" className="mb-4">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
                <form autoComplete="off"
                  id="integration-settings-form"
                  className="grid gap-4"
                  onSubmit={handleSave}
                  aria-busy={controlsDisabled}
                >
                  <div className="grid gap-2">
                    <Label htmlFor="settings-base-url">{t("settings.integration.baseUrl")}</Label>
                    <Input
                      id="settings-base-url"
                      name="baseUrl"
                      type="url"
                      value={form.baseUrl}
                      onChange={(event) => updateForm("baseUrl", event.target.value)}
                      placeholder={provider.placeholder}
                      disabled={controlsDisabled}
                      required
                    />
                  </div>

                  <div className="grid gap-2">
                    <Label htmlFor="settings-secret">{t("settings.integration.personalToken")}</Label>
                    <StoredSecretInput
                      id="settings-secret"
                      hasStoredValue={Boolean(selectedIntegration?.credentialRef)}
                      aria-label={t("settings.integration.personalToken")}
                      name="secret"
                      type="password"
                      value={form.secret}
                      autoComplete="new-password"
                      onChange={(event) => updateForm("secret", event.target.value)}
                      disabled={controlsDisabled}
                    />
                  </div>

                  <div className="flex items-start gap-2">
                    <input
                      id="settings-allow-insecure-tls"
                      name="allowInsecureTls"
                      type="checkbox"
                      checked={form.allowInsecureTls}
                      onChange={(event) => updateForm("allowInsecureTls", event.target.checked)}
                      disabled={controlsDisabled}
                      className="mt-1 size-4 accent-primary"
                    />
                    <div>
                      <Label htmlFor="settings-allow-insecure-tls" alignment="inline" className="font-medium">
                        {t("settings.integration.allowInsecureTls")}
                      </Label>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.integration.allowInsecureTlsDescription")}
                      </p>
                    </div>
                  </div>
                </form>
              </DialogBody>
              <DialogFooter>
                <Button data-dialog-cancel type="button" variant="outline" onClick={() => setSelectedKind(null)} disabled={controlsDisabled}>
                  {t("settings.common.cancel")}
                </Button>
                <Button type="submit" form="integration-settings-form" actionTone="edit" disabled={controlsDisabled}>
                  {action === "save" ? t("settings.common.saving") : t("settings.integration.save")}
                </Button>
              </DialogFooter>
            </DialogContent>
          ) : null}
        </Dialog>

        <Dialog open={deletingIntegrationKind !== null} onOpenChange={(open) => { if (!open && action === null) setDeletingIntegrationKind(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("settings.integration.delete")}</DialogTitle>
              <DialogDescription>{t("settings.integration.deleteConfirmation", { provider: deletingIntegrationProvider?.label ?? "" })}</DialogDescription>
            </DialogHeader>
            {integrationDeleteError ? <DialogBody><Alert variant="destructive" role="alert"><AlertDescription>{integrationDeleteError}</AlertDescription></Alert></DialogBody> : null}
            <DialogFooter>
              <Button data-dialog-cancel type="button" variant="outline" onClick={() => setDeletingIntegrationKind(null)} disabled={action !== null}>{t("settings.common.cancel")}</Button>
              <Button type="button" variant="destructive" onClick={() => void handleDelete()} disabled={action !== null}>{action === "delete" ? t("settings.integration.deleting") : t("settings.integration.delete")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={healthConfirmation !== null}
          onOpenChange={(open) => {
            if (!open && action === null) closeHealthConfirmation();
          }}
        >
          {healthConfirmation ? (
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("settings.integration.healthFailed")}</DialogTitle>
                <DialogDescription>
                  {t("settings.integration.healthFailedDescription", { provider: healthConfirmation.provider.label })}
                </DialogDescription>
              </DialogHeader>
              <DialogBody className="space-y-4">
                <Alert>
                  <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
                  <AlertTitle>{t("settings.health.unavailable")}</AlertTitle>
                  <AlertDescription>
                    {healthConfirmation.health.message ?? t("settings.integration.healthFailedFallback")}
                  </AlertDescription>
                </Alert>
                <details className="rounded-md border border-border bg-muted/40 p-3 text-sm">
                  <summary className="cursor-pointer font-medium">
                    {t("settings.integration.healthDetails")}
                  </summary>
                  <pre className="mt-3 whitespace-pre-wrap font-mono text-xs text-muted-foreground">
                    {healthConfirmation.health.details ?? t("settings.integration.noHealthDetails")}
                  </pre>
                </details>
              </DialogBody>
              <DialogFooter>
                <Button data-dialog-cancel
                  type="button"
                  variant="outline"
                  aria-label={healthConfirmation.saveInput
                    ? t("settings.integration.cancelSave")
                    : t("settings.integration.dismissHealth")}
                  onClick={closeHealthConfirmation}
                >
                  {healthConfirmation.saveInput ? t("settings.common.cancel") : t("settings.common.close")}
                </Button>
                {healthConfirmation.saveInput ? (
                  <Button type="button" actionTone="edit" onClick={() => void handleHealthConfirmationSave()}>
                    {action === "save" ? t("settings.common.saving") : t("settings.integration.saveAnyway")}
                  </Button>
                ) : null}
              </DialogFooter>
            </DialogContent>
          ) : null}
        </Dialog>
        </section>
        </>
      ) : null}

      {section === "projects" && !loading ? (
        hasJiraIntegration ? (
          <ManagedProjectsSettings
            jiraIntegrations={integrations.filter((integration) => integration.kind === "jira")}
            confluenceIntegrations={integrations.filter((integration) => integration.kind === "confluence")}
            validateProjectKey={validateProjectKey}
            resolveConfluenceSpace={resolveTeamConfluenceSpace}
          />
        ) : (
          <>
            <PageHeader
              title={t("nav.teamSettings")}
              titleId="settings-title"
              description={t("settings.projects.description")}
            />
            <Alert aria-labelledby="project-settings-dependency-title">
              <AlertTitle id="project-settings-dependency-title">{t("settings.projects.configureJira")}</AlertTitle>
              <AlertDescription>
                <p>{t("settings.projects.requiresJira")}</p>
                <Button asChild variant="outline" size="sm" className="mt-3">
                  <a href="#settings/integrations">{t("settings.projects.openIntegrations")}</a>
                </Button>
              </AlertDescription>
            </Alert>
          </>
        )
      ) : null}
      {section === "ai" && (loading || instructionsLoading)
        ? <StatusToast key="loading" message={t("settings.ai.loading")} variant="loading" />
        : section === "ai" && (aiSaving || instructionsSaving)
        ? <StatusToast key="saving" message={t("settings.common.saving")} variant="loading" />
        : section === "ai" && aiSaveNotice ? <StatusToast key={aiSaveNotice.revision} message={t(aiSaveNotice.key)} onDismiss={() => setAiSaveNotice(null)} /> : null}
    </main>
  );
}

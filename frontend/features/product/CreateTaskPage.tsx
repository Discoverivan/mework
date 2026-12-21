import { PageToolbar } from "@/components/shared/PageToolbar";
import { formatAiError } from "@/lib/ai-error";
import { aiSubmitKeys, handleAiSubmit } from "@/lib/ai-submit";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { APP_EVENT, emitAppEvent, subscribeAppEvent } from "@/app/app-events";
import { readUpdatedTeamMembers } from "../planning/team-members-state";
import type { TeamMember } from "@/shared/contracts/planning";
import { AudioLines, Check, ClipboardList, ExternalLink, LoaderCircle, Mic, Pencil, RefreshCw, Sparkles, Square, Trash2 } from "lucide-react";

import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { useI18n } from "@/i18n/context";
import type { TranslationKey } from "@/i18n/locales/en";
import type { TranslationParams } from "@/i18n/types";
import { ensureMicrophonePermission, openMicrophoneSettings } from "@/shared/contracts/microphone-permissions";
import type { MicrophonePermissionOutcome } from "@/shared/contracts/microphone-permissions";
import { CreateButton } from "@/components/shared/CreateButton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ManagedProject, PlanningSprint, EpicLinkJqlIssue } from "@/shared/contracts/planning";
import { listManagedProjects, listTargetSprints, previewEpicLinkJql, loadJiraAvatarData } from "../planning/api";
import type { CreatedJiraTask, JiraTaskIssueType, JiraTaskMember, TaskDraftSource } from "./create-task-api";
import { createJiraTask, generateTaskDraft, listJiraTaskTeamMembers, transcribeTaskPrompt } from "./create-task-api";
import { getAiSettings, getCachedAiSettings } from "../settings/api";
import type { AiSettingsPageData } from "@/shared/contracts/settings";
import { cn } from "@/lib/utils";

import "./create-task.css";

const UNASSIGNED_VALUE = "__unassigned__";

type VoiceErrorNotice = { key: TranslationKey; params?: TranslationParams; showMicrophoneSettings?: boolean };

function voiceErrorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") return error.message;
  return "";
}

function voiceErrorNotice(error: unknown): VoiceErrorNotice {
  const message = voiceErrorMessage(error);
  const status = /^VOICE_STT_HTTP_(\d{3})$/.exec(message)?.[1];
  if (status) {
    const httpStatus = Number(status);
    const params = { status: httpStatus };
    if (httpStatus === 402) return { key: "task.voice.providerPaymentRequired", params };
    if (httpStatus === 401 || httpStatus === 403) return { key: "task.voice.providerAuthRejected", params };
    if (httpStatus === 404) return { key: "task.voice.providerModelNotFound", params };
    if (httpStatus === 400) return { key: "task.voice.providerRequestRejected", params };
    if (httpStatus >= 300 && httpStatus < 400) return { key: "task.voice.providerRedirect", params };
    return { key: "task.voice.providerHttpError", params };
  }
  if (message === "VOICE_STT_TIMEOUT") return { key: "task.voice.requestTimeout" };
  if (message === "VOICE_STT_CONNECTION_FAILED") return { key: "task.voice.connectionFailed" };
  if (message === "No voice provider is selected") return { key: "task.voice.providerNotSelected" };
  if (message === "Selected voice provider is unavailable") return { key: "task.voice.providerUnavailable" };
  if (message === "Voice provider API key is unavailable in the operating system keyring") return { key: "task.voice.apiKeyUnavailable" };
  if (message === "Audio is empty or exceeds the 10 MB limit") return { key: "task.voice.audioTooLarge" };
  if (message === "Audio format is unsupported") return { key: "task.voice.unsupportedAudio" };
  if (message === "Voice provider returned an invalid response") return { key: "task.voice.invalidResponse" };
  if (message === "Voice provider returned no transcription text") return { key: "task.voice.emptyTranscript" };
  return { key: "task.voice.transcriptionFailed" };
}

function microphonePermissionNotice(permission: MicrophonePermissionOutcome): VoiceErrorNotice | null {
  if (permission === "authorized" || permission === "unsupported") return null;
  if (permission === "denied") return { key: "task.voice.macPermissionDenied", showMicrophoneSettings: true };
  if (permission === "restricted") return { key: "task.voice.macPermissionRestricted", showMicrophoneSettings: true };
  return { key: "task.voice.macPermissionUnavailable", showMicrophoneSettings: true };
}

function microphoneErrorNotice(error: unknown, permission: MicrophonePermissionOutcome): VoiceErrorNotice {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return permission === "authorized"
      ? { key: "task.voice.macWebCaptureDenied", showMicrophoneSettings: true }
      : { key: "task.voice.permissionDenied" };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return { key: "task.voice.deviceUnavailable" };
  return { key: "task.voice.captureFailed" };
}

function hasConfiguredVoiceProvider(data: AiSettingsPageData | null): boolean {
  const selectedId = data?.settings.voiceProviderInstanceId;
  return Boolean(selectedId && data?.voiceProviders?.some((provider) => provider.id === selectedId));
}

function readCreateTaskRouteContext(): { teamId?: string; sprintId?: string; openForm?: boolean } {
  if (typeof window === "undefined") return {};
  const query = window.location.hash.split("?", 2)[1];
  if (!query) return {};
  const params = new URLSearchParams(query);
  return {
    teamId: params.get("team") || undefined,
    sprintId: params.get("sprint") || undefined,
    openForm: params.get("new") === "1",
  };
}

type DraftCardStatus = "generating" | "ready" | "creating" | "created" | "failed";

type TeamContext = {
  members: JiraTaskMember[];
  sprints: PlanningSprint[];
  epics: EpicLinkJqlIssue[];
  membersLoading: boolean;
  sprintsLoading: boolean;
  epicsLoading: boolean;
  membersUnavailable: boolean;
  sprintsUnavailable: boolean;
  epicsUnavailable: boolean;
};

type TaskCard = {
  id: string;
  createdAt: number;
  prompt: string;
  sources: TaskDraftSource[];
  teamId?: string;
  issueType: JiraTaskIssueType;
  summary: string;
  description: string;
  epicLink: string;
  assignee: string;
  sprint: string;
  storyPoints: string;
  status: DraftCardStatus;
  error?: string;
  operationKey?: string;
  retryConfirmationRequired?: boolean;
  createdTask?: CreatedJiraTask;
};

const CREATE_TASK_STATE_KEY = "mework.create-task.state.v1";
const DRAFT_CARD_STATUSES: DraftCardStatus[] = ["generating", "ready", "creating", "created", "failed"];

type PersistedCreateTaskState = {
  cards: TaskCard[];
  selectedTeamId?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function issueTypeValue(value: unknown): JiraTaskIssueType {
  return value === "Spike" ? "Spike" : "Task";
}

function parsePersistedCard(value: unknown): TaskCard | undefined {
  if (!isRecord(value)) return undefined;
  const id = stringValue(value.id);
  const createdAt = numberValue(value.createdAt) ?? 0;
  const prompt = stringValue(value.prompt);
  const summary = stringValue(value.summary);
  const description = stringValue(value.description);
  const issueType = issueTypeValue(value.issueType);
  const epicLink = stringValue(value.epicLink);
  const assignee = stringValue(value.assignee);
  const sprint = stringValue(value.sprint);
  const storyPoints = stringValue(value.storyPoints) ?? "";
  const status = stringValue(value.status) as DraftCardStatus | undefined;
  if (!id || !prompt || summary === undefined || description === undefined || epicLink === undefined || assignee === undefined || sprint === undefined || !status || !DRAFT_CARD_STATUSES.includes(status)) {
    return undefined;
  }
  const persistedCreatedTask = isRecord(value.createdTask) ? value.createdTask : undefined;
  const createdTask = persistedCreatedTask
    && stringValue(persistedCreatedTask.id)
    && stringValue(persistedCreatedTask.key)
    && stringValue(persistedCreatedTask.url)
    ? {
        id: stringValue(persistedCreatedTask.id)!,
        key: stringValue(persistedCreatedTask.key)!,
        url: stringValue(persistedCreatedTask.url)!,
        ...(stringValue(persistedCreatedTask.warning) ? { warning: stringValue(persistedCreatedTask.warning) } : {}),
      }
    : undefined;
  const restoredAfterCreate = status === "creating";
  return {
    id,
    createdAt,
    prompt,
    sources: Array.isArray(value.sources) ? value.sources.flatMap((source) => {
      if (!isRecord(source)) return [];
      const title = stringValue(source.title);
      const url = stringValue(source.url);
      const kind = source.kind;
      return title && url && (kind === "Jira" || kind === "Confluence") ? [{ title, url, kind }] : [];
    }) : [],
    ...(stringValue(value.teamId) ? { teamId: stringValue(value.teamId) } : {}),
    issueType,
    summary,
    description,
    epicLink,
    assignee,
    sprint,
    storyPoints,
    status: restoredAfterCreate ? "ready" : status,
    ...(stringValue(value.error) && !restoredAfterCreate ? { error: stringValue(value.error) } : {}),
    ...(stringValue(value.operationKey) ? { operationKey: stringValue(value.operationKey) } : {}),
    ...(value.retryConfirmationRequired === true || restoredAfterCreate ? { retryConfirmationRequired: true } : {}),
    ...(restoredAfterCreate ? { error: "jira_task_creation_interrupted" } : {}),
    ...(createdTask ? { createdTask } : {}),
  };
}

function readPersistedCreateTaskState(): PersistedCreateTaskState {
  if (typeof window === "undefined") return { cards: [] };
  try {
    const raw = window.localStorage.getItem(CREATE_TASK_STATE_KEY);
    if (!raw) return { cards: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.cards)) return { cards: [] };
    const cards = parsed.cards.map(parsePersistedCard).filter((card): card is TaskCard => Boolean(card));
    const migrationBase = Date.now();
    const normalizedCards = cards.map((card, index) => ({
      card: card.createdAt > 0 ? card : { ...card, createdAt: migrationBase + index },
      index,
    }));
    return {
      cards: normalizedCards
        .sort((left, right) => left.card.createdAt - right.card.createdAt || left.index - right.index)
        .map(({ card }) => card),
      ...(stringValue(parsed.selectedTeamId) ? { selectedTeamId: stringValue(parsed.selectedTeamId) } : {}),
    };
  } catch {
    return { cards: [] };
  }
}

function persistCreateTaskState(state: PersistedCreateTaskState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CREATE_TASK_STATE_KEY, JSON.stringify({ version: 2, ...state }));
  } catch {
    // A private/restricted storage context must not break task creation.
  }
}

function emptyTeamContext(): TeamContext {
  return {
    members: [],
    sprints: [],
    epics: [],
    membersLoading: true,
    sprintsLoading: true,
    epicsLoading: true,
    membersUnavailable: false,
    sprintsUnavailable: false,
    epicsUnavailable: false,
  };
}

function createCardId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `task-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function nextCardCreatedAt(cards: TaskCard[]): number {
  const latestCreatedAt = cards.reduce((latest, card) => Math.max(latest, card.createdAt), 0);
  return Math.max(Date.now(), latestCreatedAt + 1);
}

function displayMemberName(member: JiraTaskMember): string {
  return member.displayName.trim() || member.id;
}

function taskErrorMessage(
  error: unknown,
  translate: (key: TranslationKey, params?: TranslationParams) => string,
): string {
  const message = typeof error === "string" ? error : isRecord(error) ? stringValue(error.message) : undefined;
  const messages: Record<string, TranslationKey> = {
    jira_task_outcome_unknown: "task.error.outcomeUnknown",
    jira_task_journal_unavailable: "task.error.journalUnavailable",
    jira_task_operation_key_required: "task.error.operationKeyRequired",
    jira_task_creation_interrupted: "task.error.interrupted",
    jira_task_sprint_unconfirmed: "task.error.sprintUnconfirmed",
  };
  if (message && Object.prototype.hasOwnProperty.call(messages, message)) return translate(messages[message]);
  if (typeof error === "string" && error.trim()) return formatAiError(error, translate);
  if (isRecord(error)) {
    const message = stringValue(error.message);
    if (message?.trim()) return formatAiError(message, translate);
    const code = stringValue(error.code);
    if (code?.trim()) return translate("task.error.createCode", { code });
  }
  return translate("task.error.create");
}

function TaskMemberAvatar({ member, managedProjectId }: { member: JiraTaskMember; managedProjectId?: string }) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let active = true;
    setSource(undefined);
    if (managedProjectId && member.avatarUrl) {
      void loadJiraAvatarData(managedProjectId, member.avatarUrl)
        .then((dataUrl) => { if (active && dataUrl) setSource(dataUrl); })
        .catch(() => undefined);
    }
    return () => { active = false; };
  }, [managedProjectId, member.id, member.avatarUrl]);
  return source ? (
    <img src={source} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover" onError={() => setSource(undefined)} />
  ) : (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium" aria-hidden="true">
      {displayMemberName(member).slice(0, 2).toUpperCase()}
    </span>
  );
}

function TaskMemberOption({ member, managedProjectId }: { member: JiraTaskMember; managedProjectId?: string }) {
  return (
    <span className="flex items-center gap-2">
      <TaskMemberAvatar member={member} managedProjectId={managedProjectId} />
      <span>{displayMemberName(member)}</span>
    </span>
  );
}

function DraftSkeletonCard() {
  const { t } = useI18n();
  return (
    <article className="rounded-xl border border-border bg-card p-4 shadow-sm" aria-label={t("task.aiThinking")} aria-busy="true" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("task.aiDraft")}</p>
            <h2 className="truncate text-base font-semibold text-foreground">{t("task.aiThinking")}</h2>
            <p className="text-sm text-muted-foreground">{t("task.preparing")}</p>
          </div>
        </div>
        <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      </div>
      <div className="mt-4 grid gap-3" aria-hidden="true">
        <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
          <div className="h-9 w-28 animate-pulse rounded-md bg-muted" />
          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("task.summary")}</span>
            <div className="h-9 animate-pulse rounded-md bg-muted" />
          </div>
        </div>
        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{t("task.description")}</span>
          <div className="h-20 animate-pulse rounded-md bg-muted" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {[t("task.epicLink"), t("task.sprint"), t("task.assignee"), t("task.storyPoints")].map((label) => (
            <div key={label} className="grid gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">{label}</span>
              <div className="h-9 animate-pulse rounded-md bg-muted" />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-border pt-3" aria-hidden="true">
        <div className="h-8 w-16 animate-pulse rounded-md bg-muted" />
        <div className="h-9 w-20 animate-pulse rounded-md bg-muted" />
      </div>
    </article>
  );
}

function taskMembers(members: TeamMember[]): JiraTaskMember[] {
  return members.filter((member) => member.active).map((member) => ({
    id: member.accountId,
    displayName: member.alias?.trim() || member.displayName,
    avatarUrl: member.avatarUrl,
    active: member.active,
  }));
}

export function CreateTaskPage() {
  const { t } = useI18n();
  const routeContext = useRef(readCreateTaskRouteContext()).current;
  const [dialogOpen, setDialogOpen] = useState(() => routeContext.openForm ?? false);
  const [prompt, setPrompt] = useState("");
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceCapturePending, setVoiceCapturePending] = useState(false);
  const [voiceProviderConfigured, setVoiceProviderConfigured] = useState(() => hasConfiguredVoiceProvider(getCachedAiSettings()));
  const [microphoneDeviceId, setMicrophoneDeviceId] = useState<string | null>(() => getCachedAiSettings()?.settings.microphoneDeviceId ?? null);
  const [voiceError, setVoiceError] = useState<VoiceErrorNotice | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceRunRef = useRef(0);
  const voiceCapturePendingRef = useRef(false);
  const voiceSettingsRevision = useRef(0);
  const [cards, setCards] = useState<TaskCard[]>(() => readPersistedCreateTaskState().cards);
  const [retryConfirmationCardId, setRetryConfirmationCardId] = useState<string>();
  const [teams, setTeams] = useState<ManagedProject[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string | undefined>(() => routeContext.teamId ?? readPersistedCreateTaskState().selectedTeamId);
  const [selectedSprintId, setSelectedSprintId] = useState(() => routeContext.sprintId ?? "");
  const [teamsLoading, setTeamsLoading] = useState(true);
  const [teamContexts, setTeamContexts] = useState<Record<string, TeamContext>>({});
  const [teamsError, setTeamsError] = useState<string | null>(null);
  const [improvingDescriptionCardId, setImprovingDescriptionCardId] = useState<string>();
  const [descriptionImprovingCardId, setDescriptionImprovingCardId] = useState<string>();
  const [descriptionImproveContext, setDescriptionImproveContext] = useState("");
  const [descriptionImproveError, setDescriptionImproveError] = useState<string>();
  const [descriptionImproveErrorCardId, setDescriptionImproveErrorCardId] = useState<string>();
  const [descriptionImproveInFlight, setDescriptionImproveInFlight] = useState(false);
  const generationInFlight = useRef(new Set<string>());

  useEffect(() => subscribeAppEvent(APP_EVENT.teamMembersChanged, ({ managedProjectId, members }) => {
    setTeamContexts((current) => current[managedProjectId] ? {
      ...current,
      [managedProjectId]: { ...current[managedProjectId], members: taskMembers(members), membersLoading: false, membersUnavailable: false },
    } : current);
  }), []);

  useEffect(() => {
    if (!routeContext.openForm) return;
    const [path, query] = window.location.hash.split("?", 2);
    const params = new URLSearchParams(query);
    params.delete("new");
    window.history.replaceState(window.history.state, "", `${path}?${params.toString()}`);
  }, [routeContext]);

  useEffect(() => {
    persistCreateTaskState({ cards, selectedTeamId });
  }, [cards, selectedTeamId]);

  useEffect(() => {
    let active = true;
    void listManagedProjects()
      .then((loaded) => {
        if (!active) return;
        setTeams(loaded);
        const restoredTeam = loaded.find((team) => team.id === selectedTeamId) ?? loaded[0];
        const restoredTeamId = restoredTeam?.id;
        setSelectedTeamId(restoredTeamId);
        setSelectedSprintId((current) => current || restoredTeam?.defaultTaskSprintId || "");
        const availableTeamIds = new Set(loaded.map((team) => team.id));
        setCards((current) => current.map((card) => {
          const teamId = card.teamId && availableTeamIds.has(card.teamId)
            ? card.teamId
            : restoredTeamId;
          return card.teamId === teamId ? card : { ...card, teamId };
        }));
      })
      .catch(() => {
        if (active) setTeamsError(t("task.error.loadTeams"));
      })
      .finally(() => {
        if (active) setTeamsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [t]);

  useEffect(() => {
    if (!selectedTeamId) return undefined;
    let active = true;
    setTeamContexts((current) => ({
      ...current,
      [selectedTeamId]: {
        ...(current[selectedTeamId] ?? emptyTeamContext()),
        membersLoading: true,
        sprintsLoading: true,
        epicsLoading: Boolean(teams.find((team) => team.id === selectedTeamId)?.epicLinkJql?.trim()),
        membersUnavailable: false,
        sprintsUnavailable: false,
        epicsUnavailable: false,
      },
    }));
    const selectedTeam = teams.find((team) => team.id === selectedTeamId);
    const epicJql = selectedTeam?.epicLinkJql?.trim();
    void Promise.allSettled([
      listJiraTaskTeamMembers(selectedTeamId),
      listTargetSprints(selectedTeamId),
      epicJql
        ? previewEpicLinkJql({ managedProjectId: selectedTeamId, jql: epicJql })
        : Promise.resolve([] as EpicLinkJqlIssue[]),
    ]).then(([membersResult, sprintsResult, epicsResult]) => {
      if (!active) return;
      const availableSprints = sprintsResult.status === "fulfilled"
        ? sprintsResult.value.filter((sprint) => sprint.usable)
        : [];
      setTeamContexts((current) => {
        const previous = current[selectedTeamId] ?? emptyTeamContext();
        const updatedMembers = readUpdatedTeamMembers(selectedTeamId);
        return {
          ...current,
          [selectedTeamId]: {
            ...previous,
            members: updatedMembers
              ? taskMembers(updatedMembers)
              : membersResult.status === "fulfilled"
              ? membersResult.value.filter((member) => member.active)
              : previous.members,
            sprints: sprintsResult.status === "fulfilled" ? availableSprints : previous.sprints,
            epics: epicsResult.status === "fulfilled" ? epicsResult.value : previous.epics,
            membersLoading: false,
            sprintsLoading: false,
            epicsLoading: false,
            membersUnavailable: membersResult.status === "rejected",
            sprintsUnavailable: sprintsResult.status === "rejected",
            epicsUnavailable: Boolean(epicJql) && epicsResult.status === "rejected",
          },
        };
      });
      if (sprintsResult.status === "fulfilled") {
        setSelectedSprintId((current) => {
          if (current && availableSprints.some((sprint) => sprint.id === current)) return current;
          const configuredSprintId = selectedTeam?.defaultTaskSprintId;
          if (configuredSprintId && availableSprints.some((sprint) => sprint.id === configuredSprintId)) {
            return configuredSprintId;
          }
          return availableSprints.find((sprint) => sprint.state === "active")?.id ?? availableSprints[0]?.id ?? "";
        });
      }
    });
    return () => {
      active = false;
    };
  }, [selectedTeamId, teams]);

  const updateCard = (id: string, update: Partial<TaskCard>) => {
    setCards((current) => current.map((card) => (card.id === id ? { ...card, ...update } : card)));
  };

  const generateCard = async (id: string, value: string) => {
    try {
      const generated = await generateTaskDraft(value);
      updateCard(id, {
        summary: generated.summary,
        description: generated.description,
        sources: generated.sources ?? [],
        status: "ready",
        error: undefined,
      });
    } catch (error) {
      updateCard(id, { status: "failed", error: taskErrorMessage(error, t) });
    }
  };

  const openDescriptionImproveDialog = (cardId: string) => {
    setImprovingDescriptionCardId(cardId);
    setDescriptionImproveContext("");
    setDescriptionImproveError(undefined);
    setDescriptionImproveErrorCardId(undefined);
  };

  const closeDescriptionImproveDialog = () => {
    if (descriptionImproveInFlight) return;
    setImprovingDescriptionCardId(undefined);
    setDescriptionImproveContext("");
    setDescriptionImproveError(undefined);
    setDescriptionImproveErrorCardId(undefined);
  };

  const improveDescriptionDisabled = !descriptionImproveContext.trim() || descriptionImproveInFlight;
  const improveDescription = async () => {
    const cardId = improvingDescriptionCardId;
    const card = cards.find((candidate) => candidate.id === cardId);
    const context = descriptionImproveContext.trim();
    if (!card || improveDescriptionDisabled) return;

    setDescriptionImproveInFlight(true);
    setDescriptionImprovingCardId(card.id);
    setDescriptionImproveError(undefined);
    setDescriptionImproveErrorCardId(undefined);
    setImprovingDescriptionCardId(undefined);
    setDescriptionImproveContext("");
    try {
      const generated = await generateTaskDraft([
        "Improve only the Jira task description.",
        "Keep the current meaning and return a complete replacement description.",
        "Do not rewrite the task summary or invent unrelated requirements.",
        `Current description:\n${card.description}`,
        `Additional context from the user:\n${context}`,
      ].join("\n\n"), card.sources);
      updateCard(card.id, { description: generated.description, sources: generated.sources ?? card.sources });
    } catch (error) {
      setDescriptionImproveError(taskErrorMessage(error, t));
      setDescriptionImproveErrorCardId(card.id);
    } finally {
      setDescriptionImproveInFlight(false);
      setDescriptionImprovingCardId(undefined);
    }
  };

  const startGeneration = (id: string, value: string) => {
    if (generationInFlight.current.has(id)) return;
    generationInFlight.current.add(id);
    setCards((current) => current.map((card) => card.id === id
      ? { ...card, status: "generating", error: undefined }
      : card));
    void generateCard(id, value).finally(() => {
      generationInFlight.current.delete(id);
    });
  };

  useEffect(() => {
    cards
      .filter((card) => card.status === "generating")
      .forEach((card) => startGeneration(card.id, card.prompt));
  }, [cards]);

  useEffect(() => {
    let active = true;
    const updateVoiceSettings = (data: AiSettingsPageData) => {
      voiceSettingsRevision.current += 1;
      setVoiceProviderConfigured(hasConfiguredVoiceProvider(data));
      setMicrophoneDeviceId(data.settings.microphoneDeviceId ?? null);
    };
    const unsubscribe = subscribeAppEvent(APP_EVENT.aiSettingsChanged, updateVoiceSettings);
    const cached = getCachedAiSettings();
    if (cached) updateVoiceSettings(cached);
    const eventRevision = voiceSettingsRevision.current;
    void getAiSettings().then((data) => { if (active && eventRevision === voiceSettingsRevision.current) updateVoiceSettings(data); }).catch(() => {
      // Keep a previously loaded selection available through transient settings errors.
    });
    return () => {
      active = false;
      unsubscribe();
      voiceRunRef.current += 1;
      voiceCapturePendingRef.current = false;
      recorderRef.current?.stop();
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (!voiceProviderConfigured) {
      voiceRunRef.current += 1;
      recorderRef.current?.stop();
      recorderRef.current = null;
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
      voiceStreamRef.current = null;
      voiceCapturePendingRef.current = false;
      setVoiceRecording(false);
      setVoiceTranscribing(false);
      setVoiceCapturePending(false);
    }
  }, [voiceProviderConfigured]);

  function stopVoiceCapture(cancel = false) {
    if (cancel) {
      voiceRunRef.current += 1;
      voiceCapturePendingRef.current = false;
      setVoiceCapturePending(false);
      setVoiceTranscribing(false);
    } else setVoiceTranscribing(true);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
    voiceStreamRef.current = null;
    setVoiceRecording(false);
  }

  async function toggleVoiceCapture() {
    setVoiceError(null);
    if (recorderRef.current?.state === "recording") { stopVoiceCapture(); return; }
    if (voiceCapturePendingRef.current) return;
    const run = ++voiceRunRef.current;
    voiceCapturePendingRef.current = true;
    setVoiceCapturePending(true);
    let permission: MicrophonePermissionOutcome = "unsupported";
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    try {
      permission = await ensureMicrophonePermission();
      if (run !== voiceRunRef.current) return;
      const permissionNotice = microphonePermissionNotice(permission);
      if (permissionNotice) {
        setVoiceError(permissionNotice);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("unavailable");
      stream = await navigator.mediaDevices.getUserMedia(microphoneDeviceId ? { audio: { deviceId: { exact: microphoneDeviceId } } } : { audio: true });
      if (run !== voiceRunRef.current) { stream.getTracks().forEach((track) => track.stop()); stream = null; return; }
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      const acquiredStream = stream;
      const recorderInstance = mimeType ? new MediaRecorder(acquiredStream, { mimeType }) : new MediaRecorder(acquiredStream);
      recorder = recorderInstance;
      const chunks: BlobPart[] = [];
      let size = 0;
      voiceStreamRef.current = acquiredStream; recorderRef.current = recorderInstance;
      recorderInstance.ondataavailable = (event) => { if (event.data.size) { size += event.data.size; if (size > 10 * 1024 * 1024) { setVoiceError({ key: "task.voice.audioTooLarge" }); stopVoiceCapture(true); return; } chunks.push(event.data); } };
      recorderInstance.onstop = () => {
        acquiredStream.getTracks().forEach((track) => track.stop());
        if (voiceStreamRef.current === acquiredStream) voiceStreamRef.current = null;
        if (recorderRef.current === recorderInstance) recorderRef.current = null;
        if (!chunks.length || run !== voiceRunRef.current) {
          if (run === voiceRunRef.current) setVoiceTranscribing(false);
          return;
        }
        const audio = new Blob(chunks, { type: recorderInstance.mimeType || "audio/webm" });
        setVoiceTranscribing(true);
        void audio.arrayBuffer().then((buffer) => transcribeTaskPrompt(new Uint8Array(buffer), audio.type || "audio/webm"))
          .then(({ text }) => { if (run === voiceRunRef.current) setPrompt((current) => `${current}${current && !/\s$/.test(current) ? " " : ""}${text}`); })
          .catch((error: unknown) => { if (run === voiceRunRef.current) setVoiceError(voiceErrorNotice(error)); })
          .finally(() => { if (run === voiceRunRef.current) setVoiceTranscribing(false); });
      };
      recorderInstance.start(500);
      setVoiceRecording(true);
      window.setTimeout(() => { if (recorderRef.current === recorderInstance) stopVoiceCapture(); }, 60_000);
    } catch (error: unknown) {
      stream?.getTracks().forEach((track) => track.stop());
      if (voiceStreamRef.current === stream) voiceStreamRef.current = null;
      if (recorderRef.current === recorder) recorderRef.current = null;
      if (run === voiceRunRef.current) {
        setVoiceError(microphoneErrorNotice(error, permission));
        stopVoiceCapture(true);
      }
    } finally {
      if (run === voiceRunRef.current) {
        voiceCapturePendingRef.current = false;
        setVoiceCapturePending(false);
      }
    }
  }

  const submitPrompt = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = prompt.trim();
    if (!value) return;
    const id = createCardId();
    setCards((current) => [
      ...current,
      {
        id,
        createdAt: nextCardCreatedAt(current),
        prompt: value,
        sources: [],
        teamId: selectedTeamId,
        issueType: "Task",
        summary: "",
        description: "",
        epicLink: teams.find((team) => team.id === selectedTeamId)?.defaultEpicLinkKey ?? "",
        assignee: UNASSIGNED_VALUE,
        sprint: selectedSprintId,
        storyPoints: "",
        status: "generating",
      },
    ]);
    setDialogOpen(false);
    setPrompt("");
    startGeneration(id, value);
  };

  const deleteCard = (id: string) => {
    setCards((current) => current.filter((card) => card.id !== id));
  };

  const createTask = async (card: TaskCard, operationKey = card.operationKey ?? card.id) => {
    if (!card.summary.trim() || !card.description.trim() || card.status !== "ready") return;
    const creatingCard = { ...card, status: "creating" as const, operationKey, error: undefined, retryConfirmationRequired: false };
    const creatingCards = cards.map((item) => item.id === card.id ? creatingCard : item);
    persistCreateTaskState({ cards: creatingCards, selectedTeamId });
    setCards(creatingCards);
    try {
      const result = await createJiraTask({
        operationKey,
        managedProjectId: card.teamId ?? "",
        issueType: card.issueType,
        summary: card.summary,
        description: card.description,
        epicLink: card.epicLink || undefined,
        assignee: card.assignee === UNASSIGNED_VALUE ? undefined : card.assignee || undefined,
        sprint: card.sprint || undefined,
        storyPoints: card.storyPoints || undefined,
      });
      updateCard(card.id, { status: "created", createdTask: result, retryConfirmationRequired: false });
    } catch (error) {
      const errorCode = typeof error === "string" ? error : isRecord(error) ? stringValue(error.message) ?? stringValue(error.code) : undefined;
      updateCard(card.id, {
        status: "ready",
        error: taskErrorMessage(error, t),
        retryConfirmationRequired: errorCode === "jira_task_outcome_unknown" || errorCode === "jira_task_creation_interrupted",
      });
    } finally {
      emitAppEvent(APP_EVENT.devOverlayScenarioInvalidated);
    }
  };

  const selectedTeam = teams.find((team) => team.id === selectedTeamId);
  const selectedContext = selectedTeamId ? teamContexts[selectedTeamId] : undefined;
  const improvingDescriptionCard = cards.find((card) => card.id === improvingDescriptionCardId);

  const renderTaskCard = (card: TaskCard) => {
    const context = card.teamId ? teamContexts[card.teamId] : undefined;
    const membersLoading = context?.membersLoading ?? false;
    const sprintsLoading = context?.sprintsLoading ?? false;
    const epicsLoading = context?.epicsLoading ?? false;
    const members = context?.members ?? [];
    const sprints = context?.sprints ?? [];
    const epics = context?.epics ?? [];
    const isDescriptionImproving = descriptionImprovingCardId === card.id;
    const hasDescriptionImproveError = descriptionImproveErrorCardId === card.id;

    if (card.status === "generating") {
      return <DraftSkeletonCard key={card.id} />;
    }

    if (card.status === "failed") {
      return (
        <article key={card.id} className="rounded-xl border border-destructive/40 bg-card p-4 shadow-sm" aria-label={t("task.draftFailedAria")} aria-live="polite">
          <h2 className="text-base font-semibold text-foreground">{t("task.draftFailed")}</h2>
          <p className="mt-2 text-sm text-destructive" role="alert">{card.error}</p>
          <div className="mt-4 flex items-center justify-between">
            <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => startGeneration(card.id, card.prompt)}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> {t("task.retry")}
            </Button>
            <Button type="button" variant="ghost" actionTone="delete" className="text-muted-foreground hover:bg-transparent hover:text-destructive" onClick={() => deleteCard(card.id)}>{t("task.delete")}</Button>
          </div>
        </article>
      );
    }

    if (card.status === "created" && card.createdTask) {
      return (
        <article
          key={card.id}
          className="create-task-created-card"
          aria-label={t("task.createdAria", { key: card.createdTask.key })}
          aria-live="polite"
        >
          <div className="create-task-created-card-head">
            <div className="create-task-created-card-main">
              <span className="create-task-created-badge">{card.createdTask.key}</span>
              <h2 className="create-task-created-title">{card.summary}</h2>
              {card.createdTask.warning ? <p className="create-task-created-warning" role="status">{taskErrorMessage(card.createdTask.warning, t)}</p> : null}
            </div>
            <Check className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          </div>
          <div className="create-task-created-actions">
            <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => deleteCard(card.id)}>
              {t("task.dismiss")}
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href={card.createdTask.url} target="_blank" rel="noreferrer">
                {t("task.openJira")} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </Button>
          </div>
        </article>
      );
    }

    return (
      <article
        key={card.id}
        className="rounded-xl border border-border bg-card p-4 shadow-sm"
        aria-label={t("task.editableDraft")}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("task.aiDraft")}</p>
            <h2 className="mt-1 text-base font-semibold text-foreground">{t("task.reviewCreate")}</h2>
          </div>
          <Pencil className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </div>
        {card.status === "created" && card.createdTask?.warning ? <p className="mb-4 text-sm text-amber-700 dark:text-amber-300" role="status">{taskErrorMessage(card.createdTask.warning, t)}</p> : null}
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[7.25rem_minmax(0,1fr)] sm:items-end">
            <div className="grid gap-2">
              <Label htmlFor={`draft-issue-type-${card.id}`}>{t("task.type")}</Label>
              <Select value={card.issueType} onValueChange={(value) => updateCard(card.id, { issueType: issueTypeValue(value) })} disabled={card.status === "creating"}>
                <SelectTrigger id={`draft-issue-type-${card.id}`} aria-label={t("task.issueType")} className="h-10 px-2.5 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Task">{t("task.task")}</SelectItem>
                  <SelectItem value="Spike">{t("task.spike")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`draft-summary-${card.id}`}>{t("task.summary")}</Label>
              <Input id={`draft-summary-${card.id}`} value={card.summary} disabled={card.status === "creating"} onChange={(event) => updateCard(card.id, { summary: event.target.value })} />
            </div>
          </div>
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`draft-description-${card.id}`}>{t("task.description")}</Label>
              {isDescriptionImproving ? (
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-primary" role="status" aria-live="polite">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  {t("task.improving")}
                </span>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 shrink-0 px-2 text-xs text-primary"
                  disabled={card.status === "creating"}
                  onClick={() => openDescriptionImproveDialog(card.id)}
                >
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("task.improveWithAi")}
                </Button>
              )}
            </div>
            <textarea autoComplete="off" id={`draft-description-${card.id}`} aria-busy={isDescriptionImproving} className="min-h-32 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" value={card.description} disabled={card.status === "creating" || isDescriptionImproving} onChange={(event) => updateCard(card.id, { description: event.target.value })} />
            {hasDescriptionImproveError ? <p className="text-xs text-destructive" role="alert">{descriptionImproveError}</p> : null}
            <p className="text-xs text-muted-foreground">{t("task.markupHelp")}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor={`draft-epic-link-${card.id}`}>{t("task.epicLink")}</Label>
              <Select value={card.epicLink} onValueChange={(value) => updateCard(card.id, { epicLink: value })} disabled={!card.teamId || epicsLoading || epics.length === 0}>
                <SelectTrigger id={`draft-epic-link-${card.id}`} aria-label={t("task.epicLink")} className="h-10 px-2"><SelectValue placeholder={epicsLoading ? t("task.loadingEpics") : epics.length ? t("task.selectEpic") : t("task.noEpics")} /></SelectTrigger>
                <SelectContent>
                  {card.epicLink && !epics.some((epic) => epic.key === card.epicLink) ? <SelectItem className="create-task-epic-item" value={card.epicLink}>{card.epicLink}</SelectItem> : null}
                  {epics.map((epic) => <SelectItem className="create-task-epic-item" key={epic.key} value={epic.key}>{epic.key} — {epic.summary}</SelectItem>)}
                </SelectContent>
              </Select>
              {context?.epicsUnavailable ? <p className="text-xs text-muted-foreground">{t("task.epicsUnavailable")}</p> : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`draft-sprint-${card.id}`}>{t("task.sprint")}</Label>
              <Select value={card.sprint} onValueChange={(value) => updateCard(card.id, { sprint: value })} disabled={sprintsLoading || sprints.length === 0}>
                <SelectTrigger id={`draft-sprint-${card.id}`} aria-label={t("task.sprint")}><SelectValue placeholder={sprintsLoading ? t("task.loadingSprints") : t("task.noSprints")} /></SelectTrigger>
                <SelectContent>
                  {sprints.map((sprint) => <SelectItem key={sprint.id} value={sprint.id}>{sprint.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {context?.sprintsUnavailable ? <p className="text-xs text-muted-foreground">{t("task.sprintsUnavailable")}</p> : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`draft-assignee-${card.id}`}>{t("task.assignee")}</Label>
              <Select value={card.assignee || UNASSIGNED_VALUE} onValueChange={(value) => updateCard(card.id, { assignee: value })} disabled={!card.teamId || membersLoading}>
                <SelectTrigger id={`draft-assignee-${card.id}`} aria-label={t("task.assignee")}><SelectValue placeholder={t("task.unassigned")} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNASSIGNED_VALUE}>{t("task.unassigned")}</SelectItem>
                  {members.map((member) => <SelectItem key={member.id} value={member.id}><TaskMemberOption member={member} managedProjectId={card.teamId} /></SelectItem>)}
                </SelectContent>
              </Select>
              {!card.teamId ? <p className="text-xs text-muted-foreground">{t("task.selectTeamMembers")}</p> : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`draft-story-points-${card.id}`}>{t("task.storyPoints")}</Label>
              <Input
                id={`draft-story-points-${card.id}`}
                aria-label={t("task.storyPoints")}
                type="number"
                min="0"
                max="100"
                step="0.5"
                inputMode="decimal"
                placeholder={t("task.optional")}
                value={card.storyPoints}
                disabled={card.status === "creating"}
                onChange={(event) => updateCard(card.id, { storyPoints: event.target.value })}
              />
            </div>
          </div>
        </div>
        <div className="mt-4 border-t border-border pt-3">
          {card.error ? (
            <Alert variant="destructive" className="mb-3">
              <AlertDescription>{taskErrorMessage(card.error, t)}</AlertDescription>
            </Alert>
          ) : null}
          <div className="flex items-center justify-between">
            {card.status === "created" && card.createdTask ? (
              <>
                <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => deleteCard(card.id)}>
                  {t("task.dismiss")}
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href={card.createdTask.url} target="_blank" rel="noreferrer">
                    {t("task.openJira")} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="ghost" actionTone="delete" className="text-muted-foreground hover:bg-transparent hover:text-destructive" onClick={() => deleteCard(card.id)}>
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("task.delete")}
                </Button>
                <Button
                  type="button"
                  actionTone="add"
                  disabled={!card.teamId || card.status === "creating" || !card.summary.trim() || !card.description.trim()}
                  onClick={() => {
                    if (card.retryConfirmationRequired) {
                      setRetryConfirmationCardId(card.id);
                    } else {
                      void createTask(card);
                    }
                  }}
                >
                  {card.status === "creating" ? t("task.creating") : card.retryConfirmationRequired ? t("task.retryCreate") : t("task.create")}
                </Button>
              </>
            )}
          </div>
        </div>
      </article>
    );
  };

  const cardColumns = [
    cards.filter((_, index) => index % 2 === 0),
    cards.filter((_, index) => index % 2 === 1),
  ];

  return (
    <section aria-labelledby="create-task-title" className="create-task-page">
      <PageHeader
        title={t("page.createTask")}
        titleId="create-task-title"
        description={t("task.pageDescription")}
        className="page-header--create-task"
      />

      <PageToolbar className="mb-4">
        <Select
          value={selectedTeamId ?? ""}
          onValueChange={(teamId) => {
            const team = teams.find((candidate) => candidate.id === teamId);
            setSelectedTeamId(teamId);
            setSelectedSprintId(team?.defaultTaskSprintId ?? "");
          }}
          disabled={teamsLoading || teams.length === 0}
        >
          <SelectTrigger id="create-task-team-select" aria-label={t("task.team")}>
            <SelectValue placeholder={teamsLoading ? t("task.loadingTeams") : t("task.selectTeam")} />
          </SelectTrigger>
          <SelectContent>
            {teams.map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="ml-auto flex items-center gap-2">
          <CreateButton
            type="button"
            onClick={() => setDialogOpen(true)}
            aria-label={t("task.new")}
            title={t("task.new")}
          />
        </div>
      </PageToolbar>

      {teamsError ? <p className="text-sm text-destructive" role="alert">{teamsError}</p> : null}
      {selectedTeam && selectedContext?.membersUnavailable ? <p className="text-sm text-muted-foreground">{t("task.membersUnavailable", { team: selectedTeam.name })}</p> : null}

      {cards.length > 0 ? (
        <div className="create-task-card-columns" aria-label={t("task.drafts")}>
          {cardColumns.map((column, columnIndex) => (
            <div className="create-task-card-column" key={columnIndex}>
              {column.map(renderTaskCard)}
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          titleId="create-task-empty-title"
          title={t("task.empty")}
          description={t("task.emptyDescription")}
          icon={<ClipboardList className="size-5" />}
        />
      )}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) stopVoiceCapture(true); setDialogOpen(open); }}>
        <DialogContent className="create-task-dialog">
          <DialogHeader>
            <DialogTitle>{t("task.describe")}</DialogTitle>
            <DialogDescription>{t("task.describeDescription")}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <form autoComplete="off" id="create-task-form" className="create-task-form" onSubmit={submitPrompt}>
              <div className="flex items-center gap-3">
                <Label htmlFor="create-task-form-sprint" alignment="inline" className="shrink-0">{t("task.sprint")}</Label>
                <Select value={selectedSprintId} onValueChange={setSelectedSprintId} disabled={selectedContext?.sprintsLoading || !selectedContext?.sprints.length}>
                  <SelectTrigger id="create-task-form-sprint" className="min-w-0" aria-label={t("task.sprint")}><SelectValue placeholder={selectedContext?.sprintsLoading ? t("task.loadingSprints") : t("task.noSprints")} /></SelectTrigger>
                  <SelectContent>{selectedContext?.sprints.map((sprint) => <SelectItem key={sprint.id} value={sprint.id}>{sprint.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <label className="sr-only" htmlFor="task-description">{t("task.describe")}</label>
              <div className="relative">
                <textarea autoComplete="off" id="task-description" className="create-task-textarea create-task-textarea--dialog pr-12" value={prompt} placeholder={t("task.describe")} autoFocus required onChange={(event) => setPrompt(event.target.value)} />
                {voiceProviderConfigured ? <Button type="button" variant="outline" size="icon"
                  className={cn("absolute right-2 top-2 z-10 overflow-hidden transition-[width,border-radius] duration-300 ease-in-out motion-reduce:transition-none", voiceRecording ? "h-9 w-32 justify-between rounded-full px-2.5" : "h-9 w-9 justify-center rounded-md")}
                  data-voice-state={voiceCapturePending ? "checking-permission" : voiceTranscribing ? "transcribing" : voiceRecording ? "recording" : "idle"}
                  aria-label={voiceCapturePending ? t("task.voice.permissionChecking") : voiceTranscribing ? t("task.voice.transcribing") : voiceRecording ? t("task.voice.stop") : t("task.voice.start")}
                  title={voiceCapturePending ? t("task.voice.permissionChecking") : voiceTranscribing ? t("task.voice.transcribing") : voiceRecording ? t("task.voice.stop") : t("task.voice.start")}
                  onClick={() => void toggleVoiceCapture()} disabled={voiceTranscribing || voiceCapturePending}>
                  {voiceCapturePending || voiceTranscribing ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : voiceRecording ? <><AudioLines className="motion-safe:animate-pulse" data-icon="inline-start" aria-hidden="true" /><span>{t("task.voice.stop")}</span><Square data-icon="inline-end" aria-hidden="true" /></> : <Mic aria-hidden="true" />}
                </Button> : null}
                {voiceError ? <Alert variant="destructive" className="mt-2 p-3">
                  <AlertDescription className="flex flex-col gap-2">
                    <span>{t(voiceError.key, voiceError.params)}</span>
                    {voiceError.showMicrophoneSettings ? <Button type="button" variant="outline" size="sm" data-action-size="inline" onClick={() => {
                      void openMicrophoneSettings().then((opened) => {
                        if (!opened) setVoiceError({ key: "task.voice.openMicrophoneSettingsFailed", showMicrophoneSettings: true });
                      });
                    }}>{t("task.voice.openMicrophoneSettings")}</Button> : null}
                  </AlertDescription>
                </Alert> : null}
                {voiceCapturePending ? <p role="status" className="mt-2 text-sm text-muted-foreground">{t("task.voice.permissionChecking")}</p> : null}
                {voiceTranscribing ? <p role="status" className="mt-2 text-sm text-muted-foreground">{t("task.voice.transcribing")}</p> : null}
              </div>
            </form>
          </DialogBody>
          <DialogFooter>
            <Button data-dialog-cancel type="button" variant="outline" onClick={() => { stopVoiceCapture(true); setDialogOpen(false); }}>{t("settings.common.cancel")}</Button>
            <Button type="submit" form="create-task-form" actionTone="add" disabled={!prompt.trim()}>
              <Sparkles aria-hidden="true" />
              {t("task.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(retryConfirmationCardId)} onOpenChange={(open) => { if (!open) setRetryConfirmationCardId(undefined); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("task.retryCreateConfirmationTitle")}</DialogTitle>
            <DialogDescription>{t("task.retryCreateConfirmationDescription")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button data-dialog-cancel type="button" variant="outline" onClick={() => setRetryConfirmationCardId(undefined)}>{t("settings.common.cancel")}</Button>
            <Button type="button" actionTone="add" onClick={() => {
              const card = cards.find((item) => item.id === retryConfirmationCardId);
              setRetryConfirmationCardId(undefined);
              if (card) void createTask(card, createCardId());
            }}>{t("task.retryCreate")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(improvingDescriptionCard)} onOpenChange={(open) => { if (!open) closeDescriptionImproveDialog(); }}>
        <DialogContent className="create-task-dialog">
          <DialogHeader>
            <div className="create-task-dialog-icon"><Sparkles aria-hidden="true" /></div>
            <DialogTitle>{t("task.improveTitle")}</DialogTitle>
            <DialogDescription>{t("task.improveDescription")}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label className="sr-only" htmlFor="description-improve-context">{t("task.additionalContext")}</label>
            <textarea autoComplete="off"
              id="description-improve-context"
              className="create-task-textarea create-task-textarea--dialog"
              value={descriptionImproveContext}
              onKeyDown={event => handleAiSubmit(event, improveDescriptionDisabled, improveDescription)}
              placeholder={t("task.contextPlaceholder")}
              autoFocus
              onChange={(event) => setDescriptionImproveContext(event.target.value)}
            />
            {descriptionImproveError ? <p className="mt-2 text-sm text-destructive" role="alert">{descriptionImproveError}</p> : null}
          </DialogBody>
          <DialogFooter className="create-task-dialog-footer">
            <Button data-dialog-cancel type="button" variant="outline" onClick={() => closeDescriptionImproveDialog()} disabled={descriptionImproveInFlight}>{t("settings.common.cancel")}</Button>
            <Button type="button" aria-keyshortcuts={aiSubmitKeys} onClick={improveDescription} disabled={improveDescriptionDisabled}>
              <Sparkles aria-hidden="true" />
              {descriptionImproveInFlight ? t("task.improving") : t("task.improve")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

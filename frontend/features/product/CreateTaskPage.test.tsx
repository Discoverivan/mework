import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CreateTaskPage } from "./CreateTaskPage";
import { createJiraTask, generateTaskDraft, listJiraTaskTeamMembers, transcribeTaskPrompt } from "./create-task-api";
import { listManagedProjects, listTargetSprints, loadJiraAvatarData, previewEpicLinkJql } from "../planning/api";
import { getAiSettings } from "../settings/api";
import type { AiSettings, AiSettingsPageData } from "@/shared/contracts/settings";
import { APP_EVENT, emitAppEvent } from "@/app/app-events";
import { clearTeamMembersStateForTests } from "../planning/team-members-state";
import { ensureMicrophonePermission, openMicrophoneSettings } from "@/shared/contracts/microphone-permissions";

vi.mock("@/shared/contracts/microphone-permissions", () => ({
  ensureMicrophonePermission: vi.fn().mockResolvedValue("unsupported"),
  openMicrophoneSettings: vi.fn().mockResolvedValue(true),
}));

vi.mock("./create-task-api", () => ({
  createJiraTask: vi.fn(),
  generateTaskDraft: vi.fn(),
  listJiraTaskTeamMembers: vi.fn(),
  transcribeTaskPrompt: vi.fn(),
}));
vi.mock("../planning/api", () => ({
  listManagedProjects: vi.fn(),
  listTargetSprints: vi.fn(),
  loadJiraAvatarData: vi.fn(),
  previewEpicLinkJql: vi.fn(),
}));
vi.mock("../settings/api", () => ({
  getAiSettings: vi.fn(),
  getCachedAiSettings: vi.fn().mockReturnValue(null),
}));

const listMembersMock = vi.mocked(listJiraTaskTeamMembers);
const listTeamsMock = vi.mocked(listManagedProjects);
const listSprintsMock = vi.mocked(listTargetSprints);
const avatarMock = vi.mocked(loadJiraAvatarData);
const epicPreviewMock = vi.mocked(previewEpicLinkJql);
const generateMock = vi.mocked(generateTaskDraft);
const createMock = vi.mocked(createJiraTask);
const transcribeMock = vi.mocked(transcribeTaskPrompt);
const getAiSettingsMock = vi.mocked(getAiSettings);
const baseAiSettings: AiSettings = {
  provider: null, model: "", reasoning: "medium", fastMode: false,
  retries: { default: 0, actions: { pullRequestReview: null, taskCreation: null, tokenBurner: null, sprintSummary: null } },
};
const noVoiceSettings = { settings: { ...baseAiSettings, voiceProviderInstanceId: null }, providers: [], voiceProviders: [] } satisfies AiSettingsPageData;
const selectedVoiceSettings = { settings: { ...baseAiSettings, voiceProviderInstanceId: "voice-example", microphoneDeviceId: "synthetic-device-1" }, providers: [], voiceProviders: [{ id: "voice-example", kind: "openai-compatible" as const, name: "Example Voice", baseUrl: "https://voice.example.invalid/v1", model: "example-model", hasApiKey: false }] } satisfies AiSettingsPageData;

const secondTeam = {
  id: "team-2",
  integrationId: "jira-2",
  jiraProjectId: "10002",
  name: "Payments team",
  boardId: "board-2",
  boardName: "Payments board",
};

beforeEach(() => {
  clearTeamMembersStateForTests();
  vi.clearAllMocks();
  vi.mocked(ensureMicrophonePermission).mockResolvedValue("unsupported");
  vi.mocked(openMicrophoneSettings).mockResolvedValue(true);
  getAiSettingsMock.mockResolvedValue(noVoiceSettings);
  window.localStorage.clear();
  window.location.hash = "";
  Element.prototype.scrollIntoView = vi.fn();
  listTeamsMock.mockResolvedValue([{
    id: "team-1",
    integrationId: "jira-1",
    jiraProjectId: "10001",
    name: "Platform team",
    boardId: "board-1",
    boardName: "Platform board",
  }]);
  listMembersMock.mockResolvedValue([
    { id: "user-1", displayName: "Ivan", active: true },
    { id: "user-2", displayName: "Inactive", active: false },
  ]);
  listSprintsMock.mockResolvedValue([
    { id: "sprint-1", boardId: "board-1", name: "Platform Sprint", state: "active", usable: true },
  ]);
  avatarMock.mockResolvedValue(null);
  epicPreviewMock.mockResolvedValue([]);
  createMock.mockResolvedValue({ id: "10001", key: "DEMO-101", url: "https://jira.example.invalid/browse/DEMO-101" });
});

describe("CreateTaskPage", () => {
  it("shows animated dictation states only after a voice provider is selected", async () => {
    let resolveTranscription: ((result: { text: string }) => void) | undefined;
    transcribeMock.mockReturnValue(new Promise((resolve) => { resolveTranscription = resolve; }));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
    class FakeRecorder {
      static isTypeSupported = () => true;
      state: RecordingState = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["synthetic audio"]) } as BlobEvent); this.onstop?.(); }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    const textarea = screen.getByPlaceholderText("Describe your task");
    await waitFor(() => expect(getAiSettingsMock).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Start dictation" })).not.toBeInTheDocument();
    await act(async () => emitAppEvent(APP_EVENT.aiSettingsChanged, selectedVoiceSettings));
    vi.mocked(ensureMicrophonePermission).mockResolvedValue("authorized");
    fireEvent.change(textarea, { target: { value: "Existing prompt " } });
    const startButton = await screen.findByRole("button", { name: "Start dictation" });
    expect(startButton).toHaveAttribute("data-voice-state", "idle");
    fireEvent.click(startButton);
    await waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: "synthetic-device-1" } } }));
    expect(ensureMicrophonePermission).toHaveBeenCalledTimes(1);
    const stopButton = await screen.findByRole("button", { name: "Stop dictation" });
    expect(stopButton).toHaveAttribute("data-voice-state", "recording");
    expect(stopButton).toHaveClass("duration-300");
    fireEvent.click(stopButton);
    const loadingButton = await screen.findByRole("button", { name: "Transcribing…" });
    expect(loadingButton).toHaveAttribute("data-voice-state", "transcribing");
    await act(async () => resolveTranscription?.({ text: "recognized words" }));
    await waitFor(() => expect(textarea).toHaveValue("Existing prompt recognized words"));
    expect(await screen.findByRole("button", { name: "Start dictation" })).toHaveAttribute("data-voice-state", "idle");
    expect(transcribeMock).toHaveBeenCalledTimes(1);
    expect(generateMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("shows provider status and billing guidance for HTTP 402 transcription failures", async () => {
    transcribeMock.mockRejectedValue("VOICE_STT_HTTP_402");
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
    class FakeRecorder {
      static isTypeSupported = () => true;
      state: RecordingState = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["synthetic audio"]) } as BlobEvent); this.onstop?.(); }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(getAiSettingsMock).toHaveBeenCalled());
    await act(async () => emitAppEvent(APP_EVENT.aiSettingsChanged, selectedVoiceSettings));
    fireEvent.click(await screen.findByRole("button", { name: "Start dictation" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop dictation" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("HTTP 402");
    expect(alert).toHaveTextContent("balance and spending limit");
    expect(generateMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("shows the macOS Settings path when native microphone permission is denied", async () => {
    const getUserMedia = vi.fn();
    vi.mocked(ensureMicrophonePermission).mockResolvedValue("denied");
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(getAiSettingsMock).toHaveBeenCalled());
    await act(async () => emitAppEvent(APP_EVENT.aiSettingsChanged, selectedVoiceSettings));
    fireEvent.click(await screen.findByRole("button", { name: "Start dictation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("System Settings → Privacy & Security → Microphone");
    fireEvent.click(screen.getByRole("button", { name: "Open Microphone Settings" }));
    expect(openMicrophoneSettings).toHaveBeenCalledTimes(1);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(transcribeMock).not.toHaveBeenCalled();
  });

  it("cancelling while microphone permission is pending prevents capture from starting later", async () => {
    let resolvePermission: ((status: "authorized") => void) | undefined;
    vi.mocked(ensureMicrophonePermission).mockImplementation(() => new Promise((resolve) => { resolvePermission = resolve; }));
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(getAiSettingsMock).toHaveBeenCalled());
    await act(async () => emitAppEvent(APP_EVENT.aiSettingsChanged, selectedVoiceSettings));
    fireEvent.click(await screen.findByRole("button", { name: "Start dictation" }));
    await waitFor(() => expect(ensureMicrophonePermission).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => { resolvePermission?.("authorized"); });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("shows a specific microphone message when exact capture is unavailable", async () => {
    const getUserMedia = vi.fn().mockRejectedValue(Object.assign(new Error("not found"), { name: "NotFoundError" }));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(getAiSettingsMock).toHaveBeenCalled());
    await act(async () => emitAppEvent(APP_EVENT.aiSettingsChanged, selectedVoiceSettings));
    fireEvent.click(await screen.findByRole("button", { name: "Start dictation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The selected microphone is unavailable.");
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: "synthetic-device-1" } } });
  });

  it("stops acquired tracks when MediaRecorder setup fails", async () => {
    const stop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } });
    class BrokenRecorder {
      static isTypeSupported = () => { throw new Error("unsupported"); };
    }
    vi.stubGlobal("MediaRecorder", BrokenRecorder);
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(getAiSettingsMock).toHaveBeenCalled());
    await act(async () => emitAppEvent(APP_EVENT.aiSettingsChanged, selectedVoiceSettings));
    fireEvent.click(await screen.findByRole("button", { name: "Start dictation" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("requires confirmation and a fresh operation key before retrying an uncertain creation", async () => {
    generateMock.mockResolvedValue({ summary: "Example task", description: "Example description" });
    createMock
      .mockRejectedValueOnce(new Error("jira_task_outcome_unknown"))
      .mockResolvedValueOnce({ id: "10002", key: "DEMO-102", url: "https://jira.example.invalid/browse/DEMO-102" });
    render(<CreateTaskPage />);

    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Example prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    const draft = await screen.findByRole("article", { name: "Editable Jira task draft" });
    fireEvent.click(within(draft).getByRole("button", { name: "Create" }));

    const createError = await within(draft).findByRole("alert");
    expect(createError).toHaveTextContent("An unknown error occurred, and we can't confirm whether Jira created this task.");
    const actionArea = within(draft).getByRole("button", { name: "Delete" }).parentElement?.parentElement;
    expect(actionArea).toContainElement(createError);
    fireEvent.click(within(draft).getByRole("button", { name: "Retry task creation" }));
    expect(screen.getByText("Jira may already contain this task. Check Jira first, and retry only if the task is not present.")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Retry task creation" }));

    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(2));
    expect(createMock.mock.calls[1][0].operationKey).not.toBe(createMock.mock.calls[0][0].operationKey);
    expect(createMock.mock.calls[1][0]).toMatchObject({ summary: "Example task", description: "Example description" });
    expect(await screen.findByRole("article", { name: "Created Jira task DEMO-102" })).toBeInTheDocument();
  });

  it("updates draft assignee choices after a saved team member change", async () => {
    generateMock.mockResolvedValue({ summary: "Example task", description: "Example description" });
    render(<CreateTaskPage />);
    await waitFor(() => expect(listMembersMock).toHaveBeenCalledWith("team-1"));
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Example prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByDisplayValue("Example task")).toBeInTheDocument();
    const calls = listMembersMock.mock.calls.length;
    act(() => emitAppEvent(APP_EVENT.teamMembersChanged, { managedProjectId: "team-1", members: [
      { accountId: "example-member", displayName: "Example Member", alias: "Example Alias", active: true, tags: ["backend"], displayOrder: 0 },
    ] }));
    fireEvent.click(screen.getByRole("combobox", { name: "Assignee" }));
    expect(await screen.findByRole("option", { name: "Example Alias" })).toBeInTheDocument();
    expect(listMembersMock).toHaveBeenCalledTimes(calls);
  });

  it("shows an inviting empty state before the first task is created", async () => {
    render(<CreateTaskPage />);

    expect(await screen.findByRole("heading", { name: "No tasks yet" })).toBeInTheDocument();
    expect(screen.getByText("Your created Jira tasks will appear here.")).toBeInTheDocument();
    expect(screen.getByRole("status").querySelector("svg.lucide-clipboard-list")).toBeInTheDocument();
    expect(screen.getByRole("status")).not.toContainElement(screen.getByRole("button", { name: "Create task" }));
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Describe your task")).toBeInTheDocument();
  });

  it("opens the compact AI description modal", async () => {
    render(<CreateTaskPage />);

    expect(screen.getByRole("heading", { name: "Create task" })).toBeInTheDocument();
    expect(screen.getByText("Create Jira tasks with AI-assisted drafts for the selected team and sprint.")).toBeInTheDocument();
    const createTaskButton = screen.getByRole("button", { name: "Create task" });
    expect(createTaskButton).toHaveClass("h-9", "bg-background");
    expect(createTaskButton.className).not.toContain("shadow-");
    expect(createTaskButton.querySelector("svg.lucide-plus")).not.toBeNull();
    expect(createTaskButton).toHaveTextContent("Create");
    const teamSelect = await screen.findByLabelText("Team");
    expect(teamSelect).toBeInTheDocument();
    expect(teamSelect.querySelector("svg.lucide-chevron-down")).toHaveClass("-mr-1");
    await waitFor(() => expect(listMembersMock).toHaveBeenCalledWith("team-1"));
    const headerControls = screen.getByLabelText("Team").closest(".mb-4");
    expect(headerControls).not.toBeNull();
    expect(within(headerControls as HTMLElement).getAllByRole("combobox")).toHaveLength(1);
    expect(screen.queryByLabelText("Sprint for new tasks")).not.toBeInTheDocument();
    expect(screen.queryByText("Product", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(listMembersMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Describe your task")).toBeInTheDocument();
  });

  it("shows an AI skeleton before rendering editable draft fields", async () => {
    let resolveDraft: ((value: { summary: string; description: string }) => void) | undefined;
    generateMock.mockReturnValue(new Promise((resolve) => { resolveDraft = resolve; }));
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Let admins filter events by actor and date." } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const skeleton = screen.getByRole("article", { name: "AI is thinking…" });
    expect(skeleton).toBeInTheDocument();
    expect(skeleton.querySelector("svg.lucide-sparkles")).toBeInTheDocument();
    expect(generateMock).toHaveBeenCalledWith("Let admins filter events by actor and date.");

    resolveDraft?.({ summary: "Add audit filters", description: "Allow filtering by actor and date." });
    const draft = await screen.findByRole("article", { name: "Editable Jira task draft" });
    expect(draft.querySelector("svg.lucide-pencil")).toBeInTheDocument();
    expect(screen.getByLabelText("Task drafts")).toHaveClass("create-task-card-columns");
    expect(screen.getByLabelText("Task drafts").querySelectorAll(".create-task-card-column")).toHaveLength(2);
    expect(screen.getByLabelText("Summary")).toHaveValue("Add audit filters");
    expect(screen.getByLabelText("Description")).toHaveValue("Allow filtering by actor and date.");
    expect(screen.getByLabelText("Issue type")).toBeEnabled();
    expect(screen.getByText("Type")).toBeInTheDocument();
    expect(screen.getByLabelText("Issue type")).toHaveClass("h-10");
    expect(screen.getByLabelText("Epic link")).toBeDisabled();
    expect(screen.getByLabelText("Epic link")).toHaveClass("h-10", "px-2");
    await waitFor(() => expect(screen.getByLabelText("Assignee")).toBeEnabled());
    expect(screen.getByLabelText("Sprint")).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Assignee"));
    expect(await screen.findByRole("option", { name: "Unassigned" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Unassigned" }));
  });

  it("improves the draft description with additional context", async () => {
    generateMock
      .mockResolvedValueOnce({ summary: "Initial summary", description: "Initial description" })
      .mockResolvedValueOnce({ summary: "Ignored summary", description: "Improved description" });
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Create task" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByLabelText("Description")).toHaveValue("Initial description");
    fireEvent.click(screen.getByRole("button", { name: "Improve with AI" }));
    expect(screen.getByRole("heading", { name: "Improve description with AI" })).toBeInTheDocument();
    const context = screen.getByPlaceholderText(/mention the affected API/);
    fireEvent.change(context, { target: { value: "Mention the audit actor and date filters." } });
    fireEvent.keyDown(context, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(screen.getByLabelText("Description")).toHaveValue("Improved description"));
    expect(screen.getByLabelText("Summary")).toHaveValue("Initial summary");
    expect(generateMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("Additional context from the user:\nMention the audit actor and date filters."),
      [],
    );
    expect(screen.queryByRole("heading", { name: "Improve description with AI" })).not.toBeInTheDocument();
  });
  it("closes the improve dialog and locks description while AI is working", async () => {
    let resolveImprovement: ((value: { summary: string; description: string }) => void) | undefined;
    generateMock
      .mockResolvedValueOnce({ summary: "Initial summary", description: "Initial description" })
      .mockReturnValueOnce(new Promise((resolve) => { resolveImprovement = resolve; }));
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Create task" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByLabelText("Description")).toHaveValue("Initial description");
    fireEvent.click(screen.getByRole("button", { name: "Improve with AI" }));
    fireEvent.change(screen.getByPlaceholderText(/mention the affected API/), { target: { value: "Add acceptance criteria." } });
    fireEvent.click(screen.getByRole("button", { name: "Improve description" }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Improve description with AI" })).not.toBeInTheDocument());
    expect(screen.getByLabelText("Description")).toBeDisabled();
    expect(screen.getByText("Improving…")).toBeInTheDocument();

    resolveImprovement?.({ summary: "Ignored summary", description: "Improved description" });
    await waitFor(() => expect(screen.getByLabelText("Description")).toHaveValue("Improved description"));
    expect(screen.getByLabelText("Description")).toBeEnabled();
  });
  it("shows an AI provider error when draft generation fails", async () => {
    generateMock.mockRejectedValue(new Error("OpenAI-compatible API authorization failed during task generation"));
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Create an audit filter" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "OpenAI-compatible API authorization failed during task generation",
    );
  });

  it("restores task draft state after leaving and returning to the section", async () => {
    generateMock.mockResolvedValue({ summary: "Persisted summary", description: "Persisted description" });
    const firstRender = render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Persist this task" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await firstRender.findByDisplayValue("Persisted summary")).toBeInTheDocument();
    firstRender.unmount();

    render(<CreateTaskPage />);
    expect(await screen.findByDisplayValue("Persisted summary")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Persisted description")).toBeInTheDocument();
  });

  it("reloads team members and sprints when the header team changes", async () => {
    listTeamsMock.mockResolvedValue([
      {
        id: "team-1",
        integrationId: "jira-1",
        jiraProjectId: "10001",
        name: "Platform team",
        boardId: "board-1",
        boardName: "Platform board",
      },
      secondTeam,
    ]);
    render(<CreateTaskPage />);
    await waitFor(() => expect(listMembersMock).toHaveBeenCalledWith("team-1"));

    fireEvent.click(screen.getByLabelText("Team"));
    fireEvent.click(await screen.findByRole("option", { name: "Payments team" }));

    await waitFor(() => {
      expect(listMembersMock).toHaveBeenCalledWith("team-2");
      expect(listSprintsMock).toHaveBeenCalledWith("team-2");
    });
  });

  it("uses the team and sprint passed from Sprint tasks", async () => {
    window.location.hash = "#product/create-task?team=team-2&sprint=sprint-2&new=1";
    listTeamsMock.mockResolvedValue([
      {
        id: "team-1",
        integrationId: "jira-1",
        jiraProjectId: "10001",
        name: "Platform team",
        boardId: "board-1",
        boardName: "Platform board",
      },
      secondTeam,
    ]);
    listSprintsMock.mockResolvedValue([
      { id: "sprint-2", boardId: "board-2", name: "Payments Sprint", state: "active", usable: true },
    ]);

    render(<CreateTaskPage />);

    expect(await screen.findByLabelText("Team")).toHaveTextContent("Payments team");
    expect(screen.queryByLabelText("Sprint for new tasks")).not.toBeInTheDocument();
    expect(listMembersMock).toHaveBeenCalledWith("team-2");
    expect(listSprintsMock).toHaveBeenCalledWith("team-2");
    expect(screen.getByRole("dialog", { name: "Describe your task" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Sprint")).toHaveTextContent("Payments Sprint"));

    generateMock.mockResolvedValue({ summary: "Route-aware task", description: "Route-selected sprint" });
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Create a route-aware task" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByLabelText("Sprint")).toHaveTextContent("Payments Sprint");
  });

  it("keeps multiple AI draft cards independent while they are generating", async () => {
    const resolvers: Array<(value: { summary: string; description: string }) => void> = [];
    generateMock.mockImplementation(() => new Promise((resolve) => { resolvers.push(resolve); }));
    render(<CreateTaskPage />);

    const submitPrompt = (value: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Create task" }));
      fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    };
    submitPrompt("First task");
    submitPrompt("Second task");

    expect(screen.getAllByRole("article", { name: "AI is thinking…" })).toHaveLength(2);
    expect(screen.getAllByText("Preparing editable task fields", { exact: true })).toHaveLength(2);
    expect(screen.getAllByText("Summary", { exact: true })).toHaveLength(2);
    expect(screen.getAllByText("Description", { exact: true })).toHaveLength(2);
    expect(generateMock).toHaveBeenNthCalledWith(1, "First task");
    expect(generateMock).toHaveBeenNthCalledWith(2, "Second task");

    resolvers[1]?.({ summary: "Second summary", description: "Second description" });
    expect((await screen.findAllByRole("article", { name: "Editable Jira task draft" }))).toHaveLength(1);
    expect(screen.getByDisplayValue("Second summary")).toBeInTheDocument();
    expect(screen.getAllByRole("article", { name: "AI is thinking…" })).toHaveLength(1);

    resolvers[0]?.({ summary: "First summary", description: "First description" });
    expect(await screen.findByDisplayValue("First summary")).toBeInTheDocument();
    expect(screen.getAllByRole("article", { name: "Editable Jira task draft" })).toHaveLength(2);
  });

  it("uses team task defaults and renders Epic candidates with assignee avatar", async () => {
    listTeamsMock.mockResolvedValue([{
      id: "team-1",
      integrationId: "jira-1",
      jiraProjectId: "10001",
      name: "Platform team",
      boardId: "board-1",
      boardName: "Platform board",
      defaultTaskSprintId: "sprint-1",
      defaultTaskSprintName: "Platform Sprint",
      defaultEpicLinkKey: "DEMO-EPIC-1",
      defaultEpicLinkSummary: "Platform epic",
      epicLinkJql: "project = DEMO AND issuetype = Epic",
    }]);
    listMembersMock.mockResolvedValue([{ id: "user-1", displayName: "Ivan Petrov", avatarUrl: "/secure/avatar/ivan", active: true }]);
    epicPreviewMock.mockResolvedValue([{ key: "DEMO-EPIC-1", summary: "Example epic" }]);
    avatarMock.mockResolvedValue("data:image/png;base64,synthetic");
    generateMock.mockResolvedValue({ summary: "Initial summary", description: "Initial description" });
    render(<CreateTaskPage />);

    await waitFor(() => expect(epicPreviewMock).toHaveBeenCalledWith({
      managedProjectId: "team-1",
      jql: "project = DEMO AND issuetype = Epic",
    }));
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Create task" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("article", { name: "Editable Jira task draft" })).toBeInTheDocument();
    expect(screen.getByLabelText("Sprint")).toHaveTextContent("Platform Sprint");
    expect(screen.getByText("DEMO-EPIC-1 — Example epic")).toBeInTheDocument();

    expect(screen.queryByLabelText("Sprint for new tasks")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Epic link"));
    expect(await screen.findByRole("option", { name: "DEMO-EPIC-1 — Example epic" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "DEMO-EPIC-1 — Example epic" }));
    fireEvent.click(screen.getByLabelText("Assignee"));
    expect(await screen.findByRole("option", { name: "Ivan Petrov" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Ivan Petrov" }));
    await waitFor(() => expect(document.querySelector('img[src="data:image/png;base64,synthetic"]')).toBeInTheDocument());
    expect(avatarMock).toHaveBeenCalledWith("team-1", "/secure/avatar/ivan");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.change(screen.getByLabelText("Story points"), { target: { value: "5" } });
    fireEvent.click(screen.getByLabelText("Issue type"));
    fireEvent.click(await screen.findByRole("option", { name: "Spike" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(createMock).toHaveBeenCalledWith({
      operationKey: expect.any(String),
      managedProjectId: "team-1",
      issueType: "Spike",
      summary: "Initial summary",
      description: "Initial description",
      epicLink: "DEMO-EPIC-1",
      assignee: "user-1",
      sprint: "sprint-1",
      storyPoints: "5",
    }));
  });

  it("edits assignee and creates the Jira task, or deletes the draft", async () => {
    generateMock.mockResolvedValue({ summary: "Initial summary", description: "Initial description" });
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Create task" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByRole("article", { name: "Editable Jira task draft" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Edited summary" } });
    await waitFor(() => expect(screen.getByLabelText("Assignee")).toBeEnabled());
    fireEvent.click(screen.getByLabelText("Assignee"));
    fireEvent.click(await screen.findByRole("option", { name: "Ivan" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(createMock).toHaveBeenCalledWith({
      operationKey: expect.any(String),
      managedProjectId: "team-1",
      issueType: "Task",
      summary: "Edited summary",
      description: "Initial description",
      epicLink: undefined,
      assignee: "user-1",
      sprint: undefined,
      storyPoints: undefined,
    }));
    const createdCard = await screen.findByRole("article", { name: "Created Jira task DEMO-101" });
    expect(createdCard.querySelector("svg.lucide-check")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Edited summary" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Summary")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Description")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open in Jira/ })).toHaveAttribute("href", "https://jira.example.invalid/browse/DEMO-101");
  });

  it("restores persisted task cards by creation date", async () => {
    window.localStorage.setItem("mework.create-task.state.v1", JSON.stringify({
      version: 2,
      selectedTeamId: "team-1",
      cards: [
        {
          id: "newer",
          createdAt: 200,
          prompt: "Newer task",
          teamId: "team-1",
          issueType: "Task",
          summary: "Newer summary",
          description: "Newer description",
          epicLink: "",
          assignee: "__unassigned__",
          sprint: "",
          storyPoints: "",
          status: "ready",
        },
        {
          id: "older",
          createdAt: 100,
          prompt: "Older task",
          teamId: "team-1",
          issueType: "Task",
          summary: "Older summary",
          description: "Older description",
          epicLink: "",
          assignee: "__unassigned__",
          sprint: "",
          storyPoints: "",
          status: "ready",
        },
      ],
    }));
    render(<CreateTaskPage />);

    const taskDrafts = screen.getByLabelText("Task drafts");
    expect(await within(taskDrafts).findByDisplayValue("Older summary")).toBeInTheDocument();
    expect(within(taskDrafts).getAllByLabelText("Summary").map((input) => (input as HTMLInputElement).value)).toEqual([
      "Older summary",
      "Newer summary",
    ]);
  });
  it("reassigns a persisted draft to an available team when its saved team no longer exists", async () => {
    window.localStorage.setItem("mework.create-task.state.v1", JSON.stringify({
      version: 2,
      selectedTeamId: "removed-team",
      cards: [{
        id: "stale-team-card",
        createdAt: 100,
        prompt: "Create a sample task",
        teamId: "removed-team",
        issueType: "Task",
        summary: "Sample task summary",
        description: "Sample task description",
        epicLink: "",
        assignee: "__unassigned__",
        sprint: "",
        storyPoints: "",
        status: "ready",
      }],
    }));
    render(<CreateTaskPage />);

    const card = await screen.findByRole("article", { name: "Editable Jira task draft" });
    const createButton = within(card).getByRole("button", { name: "Create" });
    await waitFor(() => expect(createButton).toBeEnabled());
    fireEvent.click(createButton);

    await waitFor(() => expect(createMock).toHaveBeenCalledWith(expect.objectContaining({
      managedProjectId: "team-1",
      summary: "Sample task summary",
    })));
  });

  it("keeps task cards in creation order when a draft becomes created", async () => {
    generateMock
      .mockResolvedValueOnce({ summary: "First summary", description: "First description" })
      .mockResolvedValueOnce({ summary: "Second summary", description: "Second description" });
    createMock.mockResolvedValue({ id: "10001", key: "DEMO-201", url: "https://jira.example.invalid/browse/DEMO-201" });
    render(<CreateTaskPage />);

    const submitPrompt = (value: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Create task" }));
      fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    };
    submitPrompt("First task");
    submitPrompt("Second task");

    const taskDrafts = screen.getByLabelText("Task drafts");
    await waitFor(() => expect(within(taskDrafts).getAllByRole("article", { name: "Editable Jira task draft" })).toHaveLength(2));
    const firstCard = within(taskDrafts).getAllByRole("article", { name: "Editable Jira task draft" })[0];
    fireEvent.click(within(firstCard).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(within(taskDrafts).getByRole("article", { name: "Created Jira task DEMO-201" })).toBeInTheDocument());
    expect(within(taskDrafts).getAllByRole("article")[0]).toHaveAccessibleName("Created Jira task DEMO-201");
    expect(within(taskDrafts).getAllByRole("article")[1]).toHaveAccessibleName("Editable Jira task draft");
  });

  it("deletes the editable draft without a Jira mutation", async () => {
    generateMock.mockResolvedValue({ summary: "Initial summary", description: "Initial description" });
    render(<CreateTaskPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    fireEvent.change(screen.getByPlaceholderText("Describe your task"), { target: { value: "Create task" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByRole("article", { name: "Editable Jira task draft" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));

    expect(screen.queryByRole("article", { name: "Editable Jira task draft" })).not.toBeInTheDocument();
    expect(createMock).not.toHaveBeenCalled();
  });
});

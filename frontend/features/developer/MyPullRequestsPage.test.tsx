import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MyPullRequest,
  MyPullRequestPage,
  PullRequestCommentMatch,
  PullRequestReviewSettings,
  PullRequestReviewState,
} from "@/shared/contracts/developer";
import type { AiSettingsPageData } from "@/shared/contracts/settings";
import { getAiSettings } from "../settings/api";
import {
  getPullRequestReviewSettings,
  getReviewInstructionRules,
  saveReviewInstructionRules,
  getPullRequestReviewStates,
  getPullRequestCommentMatches,
  listMyPullRequests,
  markAllPullRequestsRead,
  markPullRequestRead,
  markPullRequestDiscussionRead,
  publishPullRequestComment,
  refreshMyPullRequests,
  removePullRequestReviewer,
  savePullRequestReviewSettings,
  searchBitbucketProjects,
  searchBitbucketRepositories,
  searchBitbucketUsers,
  setPullRequestDecision,
  startPullRequestReview,
} from "./api";
import { clearPullRequestDisplayPreferencesForTests } from "./display-options";
import { MyPullRequestsPage } from "./MyPullRequestsPage";
import { APP_EVENT, emitAppEvent, subscribeAppEvent } from "@/app/app-events";

vi.mock("../settings/prompts/api", () => ({
  getPromptSettings: vi.fn().mockResolvedValue([{ action: "pullRequestReview", instructionsHash: "general-example-hash" }]),
}));

vi.mock("../settings/api", () => ({
  getAiSettings: vi.fn(),
}));

vi.mock("./api", () => ({
  getCommentDiscussions: vi.fn().mockResolvedValue([]),
  sendCommentDiscussion: vi.fn(),
  decideCommentDiscussion: vi.fn(),
  getPullRequestReviewSettings: vi.fn(),
  getReviewInstructionRules: vi.fn(),
  saveReviewInstructionRules: vi.fn(),
  getPullRequestReviewStates: vi.fn(),
  getPullRequestCommentMatches: vi.fn(),
  listMyPullRequests: vi.fn(),
  markAllPullRequestsRead: vi.fn(),
  markPullRequestRead: vi.fn(),
  markPullRequestDiscussionRead: vi.fn(),
  refreshMyPullRequests: vi.fn(),
  removePullRequestReviewer: vi.fn(),
  savePullRequestReviewSettings: vi.fn(),
  searchBitbucketProjects: vi.fn(),
  searchBitbucketRepositories: vi.fn(),
  searchBitbucketUsers: vi.fn(),
  setPullRequestDecision: vi.fn(),
  publishPullRequestComment: vi.fn(),
  startPullRequestReview: vi.fn(),
}));

const getAiSettingsMock = vi.mocked(getAiSettings);
const getSettingsMock = vi.mocked(getPullRequestReviewSettings);
const getReviewStatesMock = vi.mocked(getPullRequestReviewStates);
const getCommentMatchesMock = vi.mocked(getPullRequestCommentMatches);
const listMyPullRequestsMock = vi.mocked(listMyPullRequests);
const refreshMyPullRequestsMock = vi.mocked(refreshMyPullRequests);
const removeReviewerMock = vi.mocked(removePullRequestReviewer);
const markAllPullRequestsReadMock = vi.mocked(markAllPullRequestsRead);
const markPullRequestReadMock = vi.mocked(markPullRequestRead);
const saveSettingsMock = vi.mocked(savePullRequestReviewSettings);
const searchProjectsMock = vi.mocked(searchBitbucketProjects);
const searchRepositoriesMock = vi.mocked(searchBitbucketRepositories);
const searchUsersMock = vi.mocked(searchBitbucketUsers);
const setDecisionMock = vi.mocked(setPullRequestDecision);
const publishCommentMock = vi.mocked(publishPullRequestComment);
const startReviewMock = vi.mocked(startPullRequestReview);

const emptySettings: PullRequestReviewSettings = {
  filterMode: "deny",
  projectBlacklist: [],
  projectWhitelist: [],
  repositoryBlacklist: [],
  creatorBlacklist: [],
  repositoryWhitelist: [],
  creatorWhitelist: [],
  autoReviewEnabled: false,
  authoredAutoReviewEnabled: false,
};

const pullRequests: MyPullRequest[] = [
  {
    integrationId: "bitbucket-1",
    pullRequestId: "7",
    title: "Example pull request",
    state: "OPEN",
    repositorySlug: "sample-repository",
    repositoryName: "Sample Repository",
    projectKey: "DEMO",
    sourceBranch: "feature/provider",
    targetBranch: "main",
    authorDisplayName: "Test Author A",
    updatedDate: 1760001000000,
    latestCommit: "commit-7",
    url: "https://bitbucket.example/projects/DEMO/repos/sample-repository/pull-requests/7",
    myDecision: "needs_work",
    activity: "new",
  },
  {
    integrationId: "bitbucket-1",
    pullRequestId: "7",
    title: "Example documentation change",
    state: "OPEN",
    repositorySlug: "docs",
    repositoryName: "Docs",
    projectKey: "DEMO",
    sourceBranch: "docs/integrations",
    targetBranch: "main",
    authorDisplayName: "Test Author B",
    updatedDate: 1760000000000,
    latestCommit: "commit-8",
    myDecision: "approved",
    activity: "updated",
  },
];

const thirdPullRequest: MyPullRequest = {
  ...pullRequests[0],
  pullRequestId: "9",
  title: "Parallel review example",
  latestCommit: "commit-9",
  url: "https://bitbucket.example/projects/DEMO/repos/sample-repository/pull-requests/9",
};

const anotherPullRequest: MyPullRequest = {
  ...thirdPullRequest,
  pullRequestId: "10",
  title: "Second parallel review example",
  latestCommit: "commit-10",
  url: "https://bitbucket.example/projects/DEMO/repos/sample-repository/pull-requests/10",
};

const firstPage: MyPullRequestPage = {
  values: pullRequests,
  total: pullRequests.length,
  hasMore: false,
  lastUpdatedAt: Date.now(),
};

const aiSettingsConnected: AiSettingsPageData = {
  settings: {
    provider: "codex-cli",
    model: "gpt-5.5",
    reasoning: "medium",
    fastMode: false,
    retries: { default: 0, actions: { taskCreation: null, pullRequestReview: null, tokenBurner: null, sprintSummary: null } },
  },
  providers: [{
    id: "codex-cli",
    name: "Codex CLI",
    status: "connected",
    available: true,
    models: ["gpt-5.5"],
  }],
};

const runningReview: PullRequestReviewState = {
  runId: "run-1",
  status: "running",
  reviewedCommit: "commit-7",
  result: null,
  error: null,
  startedAt: 1,
  finishedAt: null,
};

const completedReview: PullRequestReviewState = {
  runId: "run-1",
  status: "completed",
  reviewedCommit: "commit-7",
  error: null,
  startedAt: 1,
  finishedAt: 2,
  result: {
    verdict: "needs_changes",
    description: "Coordinates an example background refresh lifecycle.",
    summary: "The change can lose data when the retry races with shutdown.",
    comments: [
      { severity: "high", file: "src/retry.ts", line: 42, comment: "Guard this operation before retrying." },
      { severity: "medium", file: "src/timeout.ts", line: 18, comment: "Handle the timeout before continuing." },
      { severity: "low", file: "src/logging.ts", line: 7, comment: "Keep the retry context in the diagnostic message." },
    ],
  },
};

async function renderFlatPage() {
  render(<MyPullRequestsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Options" }));
  const dialog = screen.getByRole("dialog", { name: "Options" });
  chooseDisplayOption(dialog, "Group by", "Don't group");
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
}

function chooseDisplayOption(dialog: HTMLElement, label: string, option: string) {
  fireEvent.click(within(dialog).getByRole("combobox", { name: label }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

describe("MyPullRequestsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPullRequestDisplayPreferencesForTests();
    window.localStorage.setItem("mework.pull-request-quick-filter.v1.reviewer", "all");
    listMyPullRequestsMock.mockResolvedValue(firstPage);
    refreshMyPullRequestsMock.mockResolvedValue(firstPage);
    getAiSettingsMock.mockResolvedValue(aiSettingsConnected);
    getSettingsMock.mockResolvedValue(emptySettings);
    vi.mocked(getReviewInstructionRules).mockResolvedValue([]);
    vi.mocked(saveReviewInstructionRules).mockImplementation(async (rules) => rules);
    getReviewStatesMock.mockResolvedValue({});
    getCommentMatchesMock.mockResolvedValue({ matches: [] });
    markPullRequestReadMock.mockResolvedValue({ integrationId: "bitbucket-1", pullRequestId: "7", activity: "read" });
    vi.mocked(markPullRequestDiscussionRead).mockResolvedValue({ revision: 1, changes: [] });
    markAllPullRequestsReadMock.mockResolvedValue({ markedCount: 2 });
    startReviewMock.mockResolvedValue(runningReview);
    setDecisionMock.mockResolvedValue({ integrationId: "bitbucket-1", pullRequestId: "7", myDecision: "approved" });
    publishCommentMock.mockResolvedValue({ commentId: 11 });
    removeReviewerMock.mockResolvedValue(undefined);
    saveSettingsMock.mockImplementation(async (settings) => settings);
    searchProjectsMock.mockResolvedValue([{ integrationId: "bitbucket-1", projectKey: "DEMO", projectName: "Example Project" }]);
    searchRepositoriesMock.mockResolvedValue([{
      integrationId: "bitbucket-1",
      projectKey: "DEMO",
      projectName: "Example Project",
      repositorySlug: "sample-repository",
      repositoryName: "Sample Repository",
    }]);
    searchUsersMock.mockResolvedValue([{ integrationId: "bitbucket-1", name: "test-author-a", displayName: "Test Author A", slug: "test-author-a" }]);
  });

  it("customizes review instructions for projects, repositories and authors", async () => {
    searchUsersMock.mockResolvedValue([{ integrationId: "bitbucket-1", name: "example-author", displayName: "Test Author A", slug: "example-author" }]);
    listMyPullRequestsMock.mockResolvedValue({ ...firstPage, values: [{ ...pullRequests[0], authorAccountName: "example-author" }] });
    render(<MyPullRequestsPage />);
    const open = await screen.findByRole("button", { name: "Review Custom instructions" });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    await waitFor(() => expect(getReviewInstructionRules).toHaveBeenCalledOnce());
    const help = screen.getByRole("button", { name: "About custom review instructions" });
    fireEvent.click(help);
    expect(screen.getByLabelText("How custom instructions work")).toHaveTextContent("Repository takes priority over Project, then Author.");
    fireEvent.click(help);
    for (const [scope, query, target, resultName, placeholder, text, search] of [
      ["Project", "DEMO", "DEMO · Example Project", "DEMO (Example Project)", "Search Bitbucket project", "Check project concurrency.", searchProjectsMock],
      ["Repository", "DEMO/sample-repository", "DEMO/sample-repository · Sample Repository", "DEMO/sample-repository · Sample Repository", "Search Bitbucket repository", "Check repository behavior.", searchRepositoriesMock],
      ["Author", "Test Author A", "Test Author A (example-author)", "Test Author A (example-author)", "Search Bitbucket display name", "Explain confirmed findings.", searchUsersMock],
    ] as const) {
      const add = screen.getByRole("button", { name: `Add ${scope} instruction rule` });
      await waitFor(() => expect(add).toBeEnabled());
      fireEvent.click(add);
      expect(screen.queryByRole("list", { name: /Bitbucket .* search results/ })).not.toBeInTheDocument();
      expect(search).not.toHaveBeenCalled();
      const input = screen.getByRole("textbox", { name: scope });
      expect(input).toHaveAttribute("placeholder", placeholder);
      fireEvent.change(input, { target: { value: query } });
      const result = await screen.findByRole("button", { name: resultName });
      if (scope === "Project") fireEvent.click(result);
      else fireEvent.keyDown(input, { key: "Enter" });
      expect(search).toHaveBeenCalledWith(query);
      expect(within(screen.getByRole("list", { name: scope })).getByText(scope === "Author" ? "Test Author A" : query, { exact: true })).toBeInTheDocument();
      const edit = screen.getByRole("button", { name: `Edit instructions for ${target}` });
      expect(edit).toHaveAttribute("aria-invalid", "true");
      fireEvent.focus(edit);
      expect(await screen.findByRole("alert")).toHaveTextContent("Enter instructions for this rule.");
      expect(screen.queryByText("Enter instructions for each rule before saving.")).not.toBeInTheDocument();
      fireEvent.click(edit);
      fireEvent.change(screen.getByRole("textbox", { name: `Instructions for ${target}` }), { target: { value: text } });
      fireEvent.click(within(screen.getByRole("dialog", { name: "Edit instructions" })).getByRole("button", { name: "Apply" }));
      expect(screen.getByRole("button", { name: `Edit instructions for ${target}` })).toHaveAttribute("aria-invalid", "false");
      if (scope === "Repository") {
        const mode = screen.getByRole("button", { name: `Instruction mode for ${target}` });
        expect(mode).toHaveTextContent("Append");
        fireEvent.click(mode);
        expect(mode).toHaveTextContent("Rewrite");
      }
    }
    const dialog = within(screen.getByRole("dialog", { name: "Review Custom instructions" }));
    expect(dialog.getAllByRole("list")).toHaveLength(3);
    expect(dialog.getAllByText("Mode", { exact: true })).toHaveLength(3);
    expect(dialog.queryByText("Deny")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveReviewInstructionRules).toHaveBeenCalledWith([
      expect.objectContaining({ integrationId: "bitbucket-1", scope: "project", externalId: "DEMO", mode: "append", instructions: "Check project concurrency." }),
      expect.objectContaining({ integrationId: "bitbucket-1", scope: "repository", externalId: "DEMO/sample-repository", mode: "replace", instructions: "Check repository behavior." }),
      expect.objectContaining({ integrationId: "bitbucket-1", scope: "author", externalId: "example-author", mode: "append", instructions: "Explain confirmed findings." }),
    ]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("confirms removing a review instruction rule before saving", async () => {
    vi.mocked(getReviewInstructionRules).mockResolvedValue([{ integrationId: "bitbucket-1", scope: "repository", externalId: "DEMO/example-repository", label: "Example Repository", mode: "append", instructions: "Check repository behavior." }]);
    render(<MyPullRequestsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Review Custom instructions" }));
    const remove = await screen.findByRole("button", { name: "Delete instructions for Example Repository" });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    const confirmation = within(screen.getByRole("alertdialog", { name: "Remove instruction rule" }));
    expect(confirmation.getByText(/Example Repository/)).toBeInTheDocument();
    expect(remove).toBeInTheDocument();
    expect(saveReviewInstructionRules).not.toHaveBeenCalled();
    fireEvent.click(confirmation.getByRole("button", { name: "Remove" }));
    expect(screen.queryByRole("button", { name: "Delete instructions for Example Repository" })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Review Custom instructions" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveReviewInstructionRules).toHaveBeenCalledWith([]));
  });

  it("defaults to pending review and remembers the chosen quick filter", async () => {
    clearPullRequestDisplayPreferencesForTests();
    window.localStorage.setItem("mework.pull-request-display-options.v1.reviewer", JSON.stringify({ grouping: "none" }));
    listMyPullRequestsMock.mockResolvedValue({ ...firstPage, values: [{ ...pullRequests[0], myDecision: "not_reviewed" }, pullRequests[1]] });
    const firstRender = render(<MyPullRequestsPage />);
    expect(await screen.findByRole("combobox", { name: "Pull request quick filters" })).toHaveTextContent("Pending your review");
    expect(await screen.findByRole("heading", { name: "Example pull request" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Example documentation change" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "Pull request quick filters" }));
    fireEvent.click(screen.getByRole("option", { name: "All" }));
    firstRender.unmount();
    render(<MyPullRequestsPage />);
    expect(await screen.findByRole("combobox", { name: "Pull request quick filters" })).toHaveTextContent("All");
    expect(await screen.findByRole("heading", { name: "Example documentation change" })).toBeInTheDocument();
  });

  it("persists display options across remounts", async () => {
    const firstRender = render(<MyPullRequestsPage />);
    await screen.findByRole("region", { name: "DEMO project" });

    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    const firstDialog = screen.getByRole("dialog", { name: "Options" });
    chooseDisplayOption(firstDialog, "Sort order", "Recently updated last");
    const groupingOptions = within(firstDialog).getByRole("group", { name: "Group by" });
    fireEvent.click(within(groupingOptions).getByRole("switch", { name: "Expand groups by default" }));
    chooseDisplayOption(firstDialog, "Group by", "Don't group");
    fireEvent.click(within(firstDialog).getByRole("button", { name: "Save" }));
    firstRender.unmount();

    render(<MyPullRequestsPage />);
    await screen.findByRole("heading", { name: "Example pull request" });
    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    const secondDialog = screen.getByRole("dialog", { name: "Options" });
    expect(within(secondDialog).getByRole("combobox", { name: "Sort order" })).toHaveTextContent("Recently updated last");
    expect(within(secondDialog).getByRole("combobox", { name: "Group by" })).toHaveTextContent("Don't group");
    expect(within(secondDialog).queryByRole("switch", { name: "Expand groups by default" })).not.toBeInTheDocument();
    chooseDisplayOption(secondDialog, "Group by", "Project");
    fireEvent.click(within(secondDialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    expect(within(screen.getByRole("dialog", { name: "Options" })).getByRole("combobox", { name: "Group by" })).toHaveTextContent("Don't group");
  });

  it("loads the complete list and marks one PR read with its latest commit", async () => {
    await renderFlatPage();

    expect(await screen.findByRole("heading", { name: "Example pull request" })).toBeInTheDocument();
    const status = screen.getByText("2 review requests").closest<HTMLElement>(".page-header-description");
    expect(status).not.toBeNull();
    expect(within(status!).getByText("Updated just now")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show pull request details" }));
    expect(screen.getByText("Pull request details")).toBeInTheDocument();
    expect(screen.getByText("Every 5 minutes")).toBeInTheDocument();
    expect(listMyPullRequestsMock).toHaveBeenCalledWith(0, 100);
    expect(refreshMyPullRequestsMock).not.toHaveBeenCalled();
    expect(screen.getByText("NEW")).toHaveAttribute("data-tooltip", "New pull request you haven't viewed yet");
    expect(screen.getByText("UPDATED")).toHaveAttribute("data-tooltip", "Updated since you last viewed it");
    expect(screen.getByText("sample-repository", { exact: false }).closest("p")).toHaveTextContent("DEMO/");
    expect(screen.getByText("NEW").closest(".pr-review-card-meta")).toBeInTheDocument();
    expect(screen.getByText("UPDATED").closest(".pr-review-card-meta")).toBeInTheDocument();
    const refreshButton = screen.getByRole("button", { name: "Refresh" });
    expect(refreshButton.querySelector("svg.lucide-refresh-cw")).not.toBeNull();
    expect(refreshButton).not.toHaveTextContent("Refresh");
    const readAllButton = screen.getByRole("button", { name: "Mark all as read" });
    expect(readAllButton).not.toHaveTextContent("Mark all as read");
    expect(readAllButton.parentElement).toBe(refreshButton.parentElement);
    const permanentFiltersButton = screen.getByRole("button", { name: "Filters" });
    expect(permanentFiltersButton).not.toHaveTextContent("Filters");
    expect(within(permanentFiltersButton.parentElement!).getAllByRole("button")[0]).toBe(permanentFiltersButton);
    expect(permanentFiltersButton.parentElement).toHaveClass("ml-auto");
    expect(readAllButton.parentElement).toBe(permanentFiltersButton.parentElement);
    const toolbarButtons = within(readAllButton.parentElement!).getAllByRole("button");
    expect(toolbarButtons).toEqual([
      permanentFiltersButton,
      screen.getByRole("button", { name: "Review Custom instructions" }),
      screen.getByRole("button", { name: "Options" }),
      refreshButton,
      readAllButton,
    ]);
    expect(toolbarButtons[toolbarButtons.length - 1]).toBe(readAllButton);
    expect(screen.getByText("Test Author A")).toHaveClass("font-normal");
    expect(screen.getByRole("img", { name: "Needs work" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Approved" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Example pull request" }).closest(".border-l-blue-500")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Read" })).not.toBeInTheDocument();
  });

  it("does not count pull requests excluded by permanent filters", async () => {
    getSettingsMock.mockResolvedValueOnce({
      ...emptySettings,
      projectBlacklist: [],
      projectWhitelist: [],
      repositoryBlacklist: ["DEMO/sample-repository"],
    });

    await renderFlatPage();

    expect(await screen.findByRole("heading", { name: "Example documentation change" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Example pull request" })).not.toBeInTheDocument();
    expect(screen.getByText("1 review request")).toBeInTheDocument();
  });

  it("filters the list to pull requests pending my review", async () => {
    const pendingPullRequest = { ...pullRequests[0], myDecision: "not_reviewed" as const, title: "Pending example pull request" };
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [pendingPullRequest, pullRequests[1]],
    });

    await renderFlatPage();
    expect(await screen.findByRole("heading", { name: "Pending example pull request" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2);
    const quickFilter = screen.getByRole("combobox", { name: "Pull request quick filters" });
    expect(quickFilter).toHaveTextContent("All");

    fireEvent.click(quickFilter);
    fireEvent.click(screen.getByRole("option", { name: "Pending your review" }));

    expect(quickFilter).toHaveTextContent("Pending your review");
    expect(screen.getByRole("heading", { name: "Pending example pull request" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Example documentation change" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Review pending" })).toBeInTheDocument();
  });

  it("groups pull requests by Bitbucket project", async () => {
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [
        pullRequests[0],
        pullRequests[1],
        { ...thirdPullRequest, projectKey: "TOOLS", title: "Tools project change" },
      ],
    });

    render(<MyPullRequestsPage />);

    const demoGroup = await screen.findByRole("region", { name: "DEMO project" });
    const toolsGroup = screen.getByRole("region", { name: "TOOLS project" });
    expect(within(demoGroup).getByText("2 pull requests")).toBeInTheDocument();
    expect(within(toolsGroup).getByText("1 pull request")).toBeInTheDocument();
    expect(within(demoGroup).queryByRole("heading", { name: "Example pull request" })).not.toBeInTheDocument();
    expect(within(toolsGroup).queryByRole("heading", { name: "Tools project change" })).not.toBeInTheDocument();
    expect(within(demoGroup).getByRole("button", { name: "Expand DEMO project" })).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(within(demoGroup).getByRole("button", { name: "Expand DEMO project" }));
    expect(within(demoGroup).getByText("sample-repository", { exact: false })).not.toHaveTextContent("DEMO/");
    expect(within(demoGroup).getByRole("heading", { name: "Example documentation change" })).toBeInTheDocument();
    expect(within(demoGroup).getByRole("heading", { name: "Example pull request" })).toBeInTheDocument();

    fireEvent.click(within(demoGroup).getByRole("button", { name: "Collapse DEMO project" }));
    expect(within(demoGroup).queryByRole("heading", { name: "Example pull request" })).not.toBeInTheDocument();
    expect(demoGroup.querySelector('[aria-hidden="true"][inert]')).toContainElement(within(demoGroup).getByText("Example pull request"));
    fireEvent.click(within(demoGroup).getByRole("button", { name: "Expand DEMO project" }));
    expect(within(demoGroup).getByRole("heading", { name: "Example pull request" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    const displayOptions = screen.getByRole("dialog", { name: "Options" });
    const sortOrder = within(displayOptions).getByRole("combobox", { name: "Sort order" });
    expect(within(displayOptions).getByRole("button", { name: "Save" })).toBeDisabled();
    const grouping = within(displayOptions).getByRole("combobox", { name: "Group by" });
    const displaySection = sortOrder.closest('[data-slot="card"]');
    expect(displaySection).toBe(grouping.closest('[data-slot="card"]'));
    expect(displaySection?.querySelector('[data-orientation="horizontal"]')).toBeInTheDocument();
    const expandProjects = within(displayOptions).getByRole("switch", { name: "Expand groups by default" });
    expect(sortOrder).toHaveTextContent("Recently updated first");
    expect(within(demoGroup).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Example pull request",
      "Example documentation change",
    ]);
    chooseDisplayOption(displayOptions, "Sort order", "Recently updated last");
    expect(within(displayOptions).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(within(demoGroup).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Example pull request",
      "Example documentation change",
    ]);
    expect(grouping).toHaveTextContent("Project");
    expect(expandProjects).toBeEnabled();
    expect(expandProjects).not.toBeChecked();
    fireEvent.click(expandProjects);
    expect(within(screen.getByRole("region", { name: "TOOLS project" })).queryByRole("heading", { name: "Tools project change" })).not.toBeInTheDocument();
    chooseDisplayOption(displayOptions, "Group by", "Author");
    expect(screen.queryByRole("region", { name: "Pull requests by Test Author A" })).not.toBeInTheDocument();
    expect(within(displayOptions).getByRole("switch", { name: "Expand groups by default" })).toBeInTheDocument();
    fireEvent.click(within(displayOptions).getByRole("button", { name: "Save" }));
    expect(screen.getByRole("region", { name: "Pull requests by Test Author A" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Pull requests by Test Author B" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    const secondOptions = screen.getByRole("dialog", { name: "Options" });
    chooseDisplayOption(secondOptions, "Group by", "Don't group");
    expect(within(secondOptions).queryByRole("switch", { name: "Expand groups by default" })).not.toBeInTheDocument();
    fireEvent.click(within(secondOptions).getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("region", { name: "DEMO project" })).not.toBeInTheDocument();
    expect(screen.getByText("DEMO/sample-repository", { exact: false })).toBeInTheDocument();
  });

  it("does not block pull requests while AI settings are pending", async () => {
    getAiSettingsMock.mockImplementation(() => new Promise(() => {}));
    await renderFlatPage();

    expect(await screen.findByRole("heading", { name: "Example pull request" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading pull request review" })).not.toBeInTheDocument();
  });

  it("saves the active mode so empty Allow hides all PRs and empty Deny shows all PRs", async () => {
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const help = screen.getByRole("button", { name: "About pull request filters" });
    fireEvent.click(help);
    expect(screen.getByLabelText("How filters work")).toHaveTextContent("An empty list shows no PRs.");
    fireEvent.click(help);
    expect(within(screen.getByRole("dialog", { name: "Filters" })).getAllByText("No Deny rules")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Allow" }));
    expect(within(screen.getByRole("dialog", { name: "Filters" })).getAllByText("No Allow rules")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    fireEvent.click(screen.getByRole("radio", { name: "Deny" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Allow" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filters" })).not.toBeInTheDocument());
    expect(saveSettingsMock).toHaveBeenCalledWith({ ...emptySettings, filterMode: "allow" });
    expect(screen.queryByRole("heading", { name: "Example pull request" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Example documentation change" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByRole("radio", { name: "Allow" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Deny" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveSettingsMock).toHaveBeenLastCalledWith(emptySettings));
    expect(await screen.findByRole("heading", { name: "Example pull request" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Example documentation change" })).toBeInTheDocument();
  });

  it("offers only projects that have not been added to the current filter list", async () => {
    searchProjectsMock.mockResolvedValue([
      { integrationId: "bitbucket-1", projectKey: "DEMO", projectName: "Example Project" },
      { integrationId: "bitbucket-1", projectKey: "SAMPLE", projectName: "Sample Project" },
    ]);
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const addProject = screen.getByRole("button", { name: "Add project filter" });
    expect(addProject).toHaveTextContent("Add");
    fireEvent.click(addProject);
    fireEvent.change(screen.getByRole("textbox", { name: "Project" }), { target: { value: "Project" } });
    fireEvent.click(await screen.findByRole("button", { name: "DEMO (Example Project)" }));
    fireEvent.click(addProject);
    fireEvent.change(screen.getByRole("textbox", { name: "Project" }), { target: { value: "Project" } });
    const remainingProject = await screen.findByRole("button", { name: "SAMPLE (Sample Project)" });
    expect(screen.queryByRole("button", { name: "DEMO (Example Project)" })).not.toBeInTheDocument();
    fireEvent.click(remainingProject);
    expect(await screen.findByRole("button", { name: "Remove SAMPLE from Deny project filters" })).toBeInTheDocument();
  });

  it("keeps configured filters visible when a deny list is long", async () => {
    const repositoryBlacklist = Array.from(
      { length: 15 },
      (_, index) => `EXAMPLE/repository-${String(index + 1).padStart(2, "0")}`,
    );
    getSettingsMock.mockResolvedValue({
      ...emptySettings,
      projectBlacklist: ["EXAMPLE"],
      repositoryBlacklist,
    });
    await renderFlatPage();

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const dialog = screen.getByRole("dialog", { name: "Filters" });
    const projectList = within(dialog).getByRole("list", { name: "Deny project filters" });
    const repositoryList = within(dialog).getByRole("list", { name: "Deny repository filters" });

    expect(projectList).toHaveTextContent("EXAMPLE");
    expect(repositoryList).toHaveTextContent(repositoryBlacklist[repositoryBlacklist.length - 1]);
    expect(within(dialog).getByRole("heading", { name: "Project" }).closest(".pr-filter-group"))
      .toHaveClass("shrink-0");
    expect(within(dialog).getByRole("heading", { name: "Repository" }).closest(".pr-filter-group"))
      .toHaveClass("shrink-0");
  });

  it("selects an author filter with Enter and applies it after saving", async () => {
    searchUsersMock.mockResolvedValue([
      { integrationId: "bitbucket-1", name: "test-author-a", displayName: "Test Author A", slug: "test-author-a" },
      { integrationId: "bitbucket-2", name: "test-author-a", displayName: "Test Author A", slug: "test-author-a" },
    ]);
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Add author filter" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Author" }), { target: { value: "Test Author A" } });
    await waitFor(() => expect(searchUsersMock).toHaveBeenCalledWith("Test Author A"));
    await screen.findByRole("button", { name: "Test Author A (test-author-a)" });
    expect(screen.getAllByRole("button", { name: "Test Author A (test-author-a)" })).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Author" }), { key: "Enter" });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveSettingsMock).toHaveBeenCalledWith({
      filterMode: "deny",
      projectBlacklist: [],
      projectWhitelist: [],
      repositoryBlacklist: [],
      creatorBlacklist: ["Test Author A"],
      repositoryWhitelist: [],
      creatorWhitelist: [],
      autoReviewEnabled: false,
      authoredAutoReviewEnabled: false,
    }));
    expect(await screen.findByRole("heading", { name: "Example documentation change" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Example pull request" })).not.toBeInTheDocument();
  });

  it("supports separate Deny and Allow filters in minimal style", async () => {
    document.documentElement.dataset.buttonStyle = "quiet";
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Deny" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Allow" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Add author filter" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Author" }), { target: { value: "Test Author A" } });
    await waitFor(() => expect(searchUsersMock).toHaveBeenCalledWith("Test Author A"));
    fireEvent.click(await screen.findByRole("button", { name: "Test Author A (test-author-a)" }));

    fireEvent.click(screen.getByRole("radio", { name: "Allow" }));
    expect(screen.getByRole("radio", { name: "Allow" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Deny" })).not.toBeChecked();
    expect(screen.queryByText("Test Author A", { selector: "li span" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add project filter" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Project" }), { target: { value: "Example Project" } });
    fireEvent.click(await screen.findByRole("button", { name: "DEMO (Example Project)" }));
    fireEvent.click(screen.getByRole("button", { name: "Add repository filter" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Repository" }), { target: { value: "sample-repository" } });
    await waitFor(() => expect(searchRepositoriesMock).toHaveBeenCalledWith("sample-repository"));
    fireEvent.click(await screen.findByRole("button", { name: /DEMO\/sample-repository/ }));
    expect(screen.queryByRole("textbox", { name: "Repository" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove Allow repository filter DEMO/sample-repository" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveSettingsMock).toHaveBeenCalledWith({
      filterMode: "allow",
      projectBlacklist: [],
      projectWhitelist: ["DEMO"],
      repositoryBlacklist: [],
      creatorBlacklist: ["Test Author A"],
      repositoryWhitelist: [],
      creatorWhitelist: [],
      autoReviewEnabled: false,
      authoredAutoReviewEnabled: false,
    }));
    delete document.documentElement.dataset.buttonStyle;
  });

  it("persists the AI auto-review toggle from options", async () => {
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    const toggle = screen.getByRole("switch", { name: "AI auto-review" });
    expect(toggle).toHaveClass("h-5", "w-9");
    expect(screen.getByText("AI auto-review", { selector: "label" })).toHaveClass("text-sm", "font-medium", "leading-tight");
    expect(screen.getByRole("button", { name: "Save" })).toHaveClass("app-action-text", "hover:text-primary");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass("app-action-text", "hover:text-primary");
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(saveSettingsMock).not.toHaveBeenCalled();
    expect(toggle).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveSettingsMock).toHaveBeenCalledWith({
      filterMode: "deny",
      projectBlacklist: [],
      projectWhitelist: [],
      repositoryBlacklist: [],
      creatorBlacklist: [],
      repositoryWhitelist: [],
      creatorWhitelist: [],
      autoReviewEnabled: true,
      authoredAutoReviewEnabled: false,
    }));
    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    expect(screen.getByRole("switch", { name: "AI auto-review" })).toBeChecked();
  });

  it("opens the PR and marks its current snapshot read", async () => {
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    expect(screen.queryByRole("link", { name: "Open in web" })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("link", { name: "Example pull request" })[0]);
    await waitFor(() => expect(markPullRequestReadMock).toHaveBeenCalledWith("bitbucket-1", "DEMO", "sample-repository", "7", "commit-7"));
    expect(screen.getAllByRole("heading", { level: 2 })[0]).toHaveTextContent("Example pull request");
  });

  it("marks a pull request viewed from the card action", async () => {
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    const moreActionsButton = screen.getAllByRole("button", { name: "More actions" })[0]!;
    fireEvent.pointerDown(moreActionsButton, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Mark as viewed" }));

    await waitFor(() => expect(markPullRequestReadMock).toHaveBeenCalledWith(
      "bitbucket-1",
      "DEMO",
      "sample-repository",
      "7",
      "commit-7",
    ));
    fireEvent.pointerDown(moreActionsButton, { button: 0, ctrlKey: false });
    expect(screen.queryByRole("menuitem", { name: "Mark as viewed" })).not.toBeInTheDocument();
  });

  it("marks all persisted PR snapshots read", async () => {
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(markAllPullRequestsReadMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("NEW")).not.toBeInTheDocument();
    expect(screen.queryByText("UPDATED")).not.toBeInTheDocument();
  });

  it("shows discussion updates separately from code and marks only opened discussions read", async () => {
    const reviewed = { ...pullRequests[0], activity: "read" as const, review: completedReview, myDecision: "approved" as const };
    listMyPullRequestsMock.mockResolvedValueOnce({ ...firstPage, values: [reviewed] });
    await renderFlatPage();
    const card = screen.getByRole("heading", { name: reviewed.title }).closest("[data-pr-status-marker]")!;
    const discussion = {
      revision: 2,
      changes: [
        { revision: 1, commentId: 12, kind: "reply" as const, actor: "Example Author", updatedAt: null },
        { revision: 2, commentId: 11, kind: "resolved" as const, actor: "Example Author", updatedAt: null },
      ],
    };
    emitAppEvent(APP_EVENT.reviewerPullRequestsUpdated, { ...firstPage, values: [{ ...reviewed, discussion }] });
    const indicator = await screen.findByRole("button", { name: `Discussion updates for ${reviewed.title}: 2` });
    expect(card).toHaveClass("border-l-discussion");
    expect(screen.queryByText("UPDATED")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "AI review results" }));
    expect(markPullRequestDiscussionRead).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog", { name: "AI review results" })).getAllByRole("button", { name: "Close" }).find(button => button.hasAttribute("data-dialog-cancel"))!);
    fireEvent.click(indicator);
    expect(await screen.findByText("A reply was added or updated in your discussion")).toBeInTheDocument();
    expect(screen.getByText("Your discussion was resolved")).toBeInTheDocument();
    vi.mocked(markPullRequestDiscussionRead).mockResolvedValueOnce({ ...discussion, changes: [discussion.changes[1]] });
    const reply = screen.getByRole("link", { name: "Open discussion for comment 12" });
    expect(reply).toHaveAttribute("href", `${reviewed.url}/overview?commentId=12`);
    fireEvent.click(reply);
    await waitFor(() => expect(markPullRequestDiscussionRead).toHaveBeenCalledWith(expect.objectContaining({ discussion }), 12));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Open discussion for comment 12" })).not.toBeInTheDocument());
    expect(card).toHaveClass("border-l-discussion");
    vi.mocked(markPullRequestDiscussionRead).mockResolvedValueOnce({ revision: 2, changes: [] });
    fireEvent.click(screen.getByRole("button", { name: "Mark discussion updates as read" }));
    await waitFor(() => expect(card).toHaveClass("border-l-transparent"));
    expect(startReviewMock).not.toHaveBeenCalled();
  });

  it("starts an AI review with the complete PR payload and shows AI review…", async () => {
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    const startButton = screen.getAllByRole("button", { name: "Start AI review" })[0];
    expect(startButton).toHaveAttribute("data-tooltip", "Start AI review");
    expect(startButton.querySelector("svg.lucide-sparkles")).toBeInTheDocument();
    fireEvent.click(startButton);
    await waitFor(() => expect(startReviewMock).toHaveBeenCalledWith(expect.objectContaining(pullRequests[0])));
    expect(await screen.findByRole("button", { name: "AI review…" })).toBeDisabled();
  });

  it("starts three AI reviews concurrently without replacing their pending state", async () => {
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [pullRequests[0], thirdPullRequest, anotherPullRequest],
      total: 3,
    });
    const resolvers: Array<(review: PullRequestReviewState | PromiseLike<PullRequestReviewState>) => void> = [];
    startReviewMock.mockImplementation(() => new Promise<PullRequestReviewState>((resolve) => {
      resolvers.push(resolve);
    }));

    await renderFlatPage();
    await screen.findByRole("heading", { name: "Parallel review example" });
    const reviewButtons = screen.getAllByRole("button", { name: "Start AI review" });
    expect(reviewButtons).toHaveLength(3);
    reviewButtons.forEach((button) => fireEvent.click(button));

    await waitFor(() => expect(startReviewMock).toHaveBeenCalledTimes(3));
    expect(screen.getAllByRole("button", { name: "AI review…" })).toHaveLength(3);
    resolvers.forEach((resolve) => resolve(runningReview));
  });

  it("keeps scoped review details current when general instructions change", async () => {
    const review = {
      ...completedReview,
      instructionsChanged: false,
      execution: { provider: "codex-cli" as const, providerName: "Codex CLI", providerInstanceId: null, model: "example-model", reasoning: "high" as const, mode: "normal" as const, instructionsHash: "scoped-example-hash" },
    };
    listMyPullRequestsMock.mockResolvedValue({ ...firstPage, values: [{ ...pullRequests[0], review }] });
    await renderFlatPage();
    fireEvent.click(await screen.findByRole("button", { name: "Show review details" }));
    const details = await screen.findByRole("dialog", { name: "Review details" });
    expect(details).toHaveTextContent("example-model");
    expect(details).not.toHaveTextContent("Instructions changed");
    const reads = listMyPullRequestsMock.mock.calls.length;
    listMyPullRequestsMock.mockResolvedValue({ ...firstPage, values: [{ ...pullRequests[0], review: { ...review, instructionsChanged: true } }] });
    emitAppEvent(APP_EVENT.aiPromptSettingsChanged, {
      action: "pullRequestReview", instructions: "Updated general instructions.", instructionsHash: "updated-example-hash",
      defaultInstructions: "", protectedRules: "", customized: true, includeFixExamples: true,
    });
    await waitFor(() => expect(listMyPullRequestsMock).toHaveBeenCalledTimes(reads + 1));
    await waitFor(() => expect(details).toHaveTextContent("Instructions changed"));
    expect(refreshMyPullRequestsMock).not.toHaveBeenCalled();
  });

  it("opens AI review errors and allows retrying the review", async () => {
    let resolveReview!: (review: PullRequestReviewState) => void;
    startReviewMock.mockImplementationOnce(() => new Promise<PullRequestReviewState>((resolve) => {
      resolveReview = resolve;
    }));
    const failedReview: PullRequestReviewState = {
      runId: "run-failed-example",
      instructionsChanged: true,
      status: "failed",
      reviewedCommit: "commit-7",
      result: null,
      error: "ai_output_token_limit_reached",
      startedAt: 1,
      finishedAt: 2,
      execution: { provider: "codex-cli", providerName: "Codex CLI", providerInstanceId: null, model: "example-failed-model", reasoning: "high", mode: "normal" },
    };
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: failedReview }, pullRequests[1]],
    });

    await renderFlatPage();
    const rerunButton = await screen.findByRole("button", { name: "Re-run review" });
    expect(rerunButton).toHaveClass("h-5", "w-3.5");
    expect(rerunButton.parentElement).toBe(screen.getByText("AI review error"));
    expect(screen.getByText("AI review error")).toHaveClass("text-destructive");
    expect(screen.getByRole("button", { name: "AI review error" }).querySelector("svg.lucide-sparkles")).not.toHaveClass("text-destructive");
    expect(screen.getByRole("button", { name: "AI review error" })).toHaveAttribute("data-button-variant", "destructive");
    fireEvent.click(screen.getByRole("button", { name: "Show review details" }));
    let failureDetails = await screen.findByRole("dialog", { name: "Review details" });
    expect(failureDetails).toHaveTextContent("Review ended:");
    expect(failureDetails).toHaveTextContent("Codex CLI");
    expect(failureDetails).toHaveTextContent("example-failed-model");
    expect(failureDetails).toHaveTextContent("Instructions changed");
    fireEvent.click(screen.getByRole("button", { name: "Show review details" }));
    fireEvent.click(await screen.findByRole("button", { name: "AI review error" }));

    let dialog = await screen.findByRole("dialog", { name: "AI review results" });
    expect(within(dialog).getByText(/^The model reached its output-token limit/)).toBeInTheDocument();
    expect(within(dialog).getAllByRole("button").map((button) => button.textContent)).toEqual(["", "Close", "Retry review", "Close"]);
    expect(within(dialog).getByRole("link", { name: "Open in browser" })).toHaveAttribute("href", pullRequests[0].url);
    fireEvent.click(within(dialog).getByRole("button", { name: "Show review details" }));
    failureDetails = await screen.findByRole("dialog", { name: "Review details" });
    expect(failureDetails).toHaveTextContent("example-failed-model");
    expect(failureDetails.querySelector("time")).toHaveAttribute("dateTime", new Date(failedReview.finishedAt!).toISOString());
    fireEvent.click(within(dialog).getByRole("button", { name: "Show review details" }));
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "AI review results" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "AI review error" }));
    dialog = await screen.findByRole("dialog", { name: "AI review results" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry review" }));
    await waitFor(() => expect(startReviewMock).toHaveBeenCalledWith(expect.objectContaining({
      integrationId: pullRequests[0].integrationId,
      pullRequestId: pullRequests[0].pullRequestId,
    })));
    expect(screen.getByRole("button", { name: "AI review…" }).querySelector("svg.lucide-sparkles")).not.toHaveClass("text-primary");
    expect(screen.getByText("AI review in progress").closest('[role="status"]')).toBeInTheDocument();
    expect(screen.queryByText("AI review error")).not.toBeInTheDocument();
    resolveReview({
      ...runningReview,
      arbitrationProgress: { stage: "final", completed: 3, total: 3 },
      progress: { phase: "waiting_quota", retryAt: Date.UTC(2026, 0, 2, 12) },
    });
    const progress = (await screen.findByText(/^Waiting for provider \u00b7 retry after/)).closest('[role="status"]');
    expect(progress).toHaveTextContent("Reviewers 3/3");
  });

  it("excludes a repository from the PR actions menu", async () => {
    await renderFlatPage();
    const card = (await screen.findByRole("heading", { name: "Example pull request" })).closest("[class*='border-l-']") as HTMLElement;
    fireEvent.pointerDown(within(card).getByRole("button", { name: "More actions" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Exclude repository" }));
    await waitFor(() => expect(saveSettingsMock).toHaveBeenCalledWith(expect.objectContaining({
      projectBlacklist: [],
      projectWhitelist: [],
      repositoryBlacklist: ["DEMO/sample-repository"],
    })));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Example pull request" })).not.toBeInTheDocument());
  });

  it("excludes an author from the PR actions menu", async () => {
    let finishExclusion!: () => void;
    saveSettingsMock.mockImplementationOnce((settings) => new Promise((resolve) => {
      finishExclusion = () => resolve(settings);
    }));
    await renderFlatPage();
    const card = (await screen.findByRole("heading", { name: "Example pull request" })).closest("[class*='border-l-']") as HTMLElement;
    fireEvent.pointerDown(within(card).getByRole("button", { name: "More actions" }), { button: 0, ctrlKey: false });
    expect(within(screen.getByRole("menu")).getAllByRole("separator")).toHaveLength(3);
    fireEvent.click(screen.getByRole("menuitem", { name: "Exclude author" }));
    await waitFor(() => expect(saveSettingsMock).toHaveBeenCalledWith(expect.objectContaining({ creatorBlacklist: ["Test Author A"] })));
    expect(screen.getByRole("button", { name: "Filters" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Options" }));
    const autoReview = screen.getByRole("switch", { name: "AI auto-review" });
    expect(autoReview).toBeDisabled();
    finishExclusion();
    await waitFor(() => expect(autoReview).toBeEnabled());
    fireEvent.click(autoReview);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveSettingsMock).toHaveBeenLastCalledWith(expect.objectContaining({ creatorBlacklist: ["Test Author A"], autoReviewEnabled: true })));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Example pull request" })).not.toBeInTheDocument());
  });

  it("opens custom instructions from a PR and saves the scoped rule", async () => {
    listMyPullRequestsMock.mockResolvedValue({ ...firstPage, values: [{ ...pullRequests[0], authorAccountName: "example-author" }] });
    await renderFlatPage();
    const card = (await screen.findByRole("heading", { name: "Example pull request" })).closest("[class*='border-l-']") as HTMLElement;
    fireEvent.pointerDown(within(card).getByRole("button", { name: "More actions" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("menuitem", { name: "Custom instructions for author" }));
    const editor = within(await screen.findByRole("dialog", { name: "Edit instructions" }));
    fireEvent.change(editor.getByRole("textbox", { name: "Instructions for Test Author A (example-author)" }), { target: { value: "Explain confirmed findings." } });
    fireEvent.click(editor.getByRole("button", { name: "Apply" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Review Custom instructions" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveReviewInstructionRules).toHaveBeenCalledWith([
      expect.objectContaining({ integrationId: "bitbucket-1", scope: "author", externalId: "example-author", mode: "append", instructions: "Explain confirmed findings." }),
    ]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("confirms removal of the current reviewer from the PR actions menu", async () => {
    await renderFlatPage();
    const card = (await screen.findByRole("heading", { name: "Example pull request" })).closest("[class*='border-l-']") as HTMLElement;
    fireEvent.pointerDown(within(card).getByRole("button", { name: "More actions" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove me as reviewer" }));
    expect(removeReviewerMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove reviewer" }));
    await waitFor(() => expect(removeReviewerMock).toHaveBeenCalledWith(expect.objectContaining({ pullRequestId: "7" }), expect.any(String)));
  });

  it("publishes review decisions concurrently for different pull requests", async () => {
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: completedReview }, pullRequests[1]],
    });
    let finishDecision!: () => void;
    let finishOtherDecision!: () => void;
    setDecisionMock.mockImplementationOnce(() => new Promise((resolve) => {
      finishDecision = () => resolve({ integrationId: "bitbucket-1", pullRequestId: "7", myDecision: "approved" });
    })).mockImplementationOnce(() => new Promise((resolve) => {
      finishOtherDecision = () => resolve({ integrationId: "bitbucket-1", pullRequestId: "7", myDecision: "needs_work" });
    }));
    await renderFlatPage();
    const card = (await screen.findByRole("heading", { name: "Example pull request" })).closest("[class*='border-l-']") as HTMLElement;
    fireEvent.pointerDown(within(card).getByRole("button", { name: "Review decision" }), { button: 0, ctrlKey: false });
    expect(setDecisionMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Approve" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(setDecisionMock).toHaveBeenCalledWith(expect.objectContaining({ pullRequestId: "7" }), "approve"));
    expect(within(card).getByRole("button", { name: "Review decision" })).toBeDisabled();
    // The same PR number in a different repository is an independent action.
    const otherCard = screen.getByRole("heading", { name: "Example documentation change" }).closest("[class*='border-l-']") as HTMLElement;
    const otherDecisionButton = within(otherCard).getByRole("button", { name: "Review decision" });
    expect(otherDecisionButton).not.toBeDisabled();
    fireEvent.pointerDown(otherDecisionButton, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Needs work" }));
    await waitFor(() => expect(setDecisionMock).toHaveBeenCalledWith(
      expect.objectContaining({ repositorySlug: "docs", pullRequestId: "7" }), "needs_work",
    ));
    expect(otherDecisionButton).toBeDisabled();
    finishOtherDecision();
    await waitFor(() => expect(otherDecisionButton).not.toBeDisabled());
    expect(within(card).getByRole("button", { name: "Review decision" })).toBeDisabled();
    fireEvent.click(within(card).getByRole("button", { name: "AI review results" }));
    const dialog = await screen.findByRole("dialog", { name: "AI review results" });
    await waitFor(() => expect(dialog).toHaveFocus());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Needs work" })).toBeDisabled();
    const invalidateCounts = vi.fn();
    const unsubscribeCounts = subscribeAppEvent(APP_EVENT.pullRequestActivityChanged, invalidateCounts);
    finishDecision();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Needs work" })).not.toBeDisabled());
    expect(invalidateCounts).toHaveBeenCalledOnce();
    unsubscribeCounts();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).find(button => button.hasAttribute("data-dialog-cancel"))!);
    await waitFor(() => expect(within(card).getByRole("button", { name: "Review decision" }).querySelector("svg.lucide-circle-check")).toBeInTheDocument());
  });

  it("shows an approved AI verdict and a message when the review has no comments", async () => {
    const approvedReview: PullRequestReviewState = {
      ...completedReview,
      result: { ...completedReview.result!, verdict: "ok", comments: [] },
    };
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: approvedReview }, pullRequests[1]],
    });

    await renderFlatPage();

    expect(await screen.findByRole("button", { name: "AI review results" })).toBeInTheDocument();
    expect(screen.getByLabelText("AI verdict: Approved")).toHaveClass("text-success");
    expect(screen.getByLabelText("AI verdict: Approved")).toHaveTextContent("Approved");
    const reviewResultsButton = screen.getByRole("button", { name: "AI review results" });
    expect(reviewResultsButton).toHaveAttribute("data-action-tone", "success");
    expect(reviewResultsButton.querySelector("svg.lucide-sparkles")).not.toHaveClass("text-success");
    const completedCard = reviewResultsButton.closest(".rounded-lg");
    expect(completedCard).not.toBeNull();
    expect(within(completedCard as HTMLElement).getByRole("button", { name: "More actions" }).parentElement)
      .toBe(reviewResultsButton.parentElement);
    fireEvent.click(reviewResultsButton);
    const dialog = await screen.findByRole("dialog", { name: "AI review results" });
    expect(within(dialog).getByText("The AI review has no comments.")).toBeInTheDocument();
    expect(dialog.querySelector("details")).toBeNull();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).find(button => button.hasAttribute("data-dialog-cancel"))!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "AI review results" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "AI review results" }));
    expect(within(await screen.findByRole("dialog", { name: "AI review results" })).getByText("The AI review has no comments.")).toBeInTheDocument();
  });
  it("reconciles a completed review when the completion event was missed", async () => {
    getReviewStatesMock.mockResolvedValue({
      "bitbucket-1:DEMO:sample-repository:7": completedReview,
    });
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    fireEvent.click(screen.getAllByRole("button", { name: "Start AI review" })[0]);
    expect(await screen.findByRole("button", { name: "AI review results" }, { timeout: 7_000 })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "AI review results" })).not.toBeInTheDocument();
    expect(getReviewStatesMock).toHaveBeenCalled();
  }, 8_000);

  it("opens persisted review results and can restart the review", async () => {
    const markdownReview: PullRequestReviewState = {
      ...completedReview,
      finishedAt: Date.now() - 5 * 60_000,
      execution: { provider: "codex-cli", providerName: "Codex CLI", providerInstanceId: null, model: "example-review-model", reasoning: "high", mode: "fast" },
      result: {
        ...completedReview.result!,
        summary: `${completedReview.result!.summary}\n\n- **Check shutdown order**\n- Keep \`retry\` guarded\n\nFirst explanation line\nSecond explanation line  \nFinal explanation line\n\nSeparate explanation paragraph`,
        comments: completedReview.result!.comments.map((comment, index) => index === 1
          ? { ...comment, file: `src://${comment.file}`, comment: `${comment.comment}\n\n1. Check the timer\n   Continue checking\n2. Retry safely\n\nUse the same version; for example: \`\`\`kotlin\nretry(item, "v1")\n\`\`\`\n\n| Version | Action |\n| --- | --- |\n| v1 | ~~Replace~~ Keep |\n\n- [x] Preserve version` }
          : { ...comment, file: `dst://${comment.file}` }),
      },
    };
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: markdownReview }, pullRequests[1]],
    });
    await renderFlatPage();
    await screen.findByRole("button", { name: "AI review results" });
    expect(screen.getByLabelText("AI verdict: Needs work")).toHaveTextContent("Needs work");
    expect(screen.getByRole("button", { name: "Show review details" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "AI review results" }));
    await waitFor(() => expect(markPullRequestReadMock).toHaveBeenCalledWith("bitbucket-1", "DEMO", "sample-repository", "7", "commit-7"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Example pull request" }).closest(".border-l-transparent")).toBeInTheDocument());
    const dialog = await screen.findByRole("dialog", { name: "AI review results" });
    expect(dialog).toHaveTextContent("DEMO/sample-repository #7");
    expect(dialog).toHaveTextContent("Example pull request");
    expect(dialog).toHaveTextContent("Test Author A");
    expect(dialog).toHaveTextContent("Needs work");
    expect(dialog).toHaveTextContent("AI summary");
    expect(dialog).not.toHaveTextContent("Review completed:");
    const verdictBadge = within(dialog).getByLabelText("AI verdict: Needs work");
    fireEvent.click(within(verdictBadge).getByRole("button", { name: "Show review details" }));
    const reviewDetails = await screen.findByRole("dialog", { name: "Review details" });
    expect(reviewDetails).toHaveTextContent("Review completed:");
    expect(within(reviewDetails).getByText(/5m ago/)).toHaveAttribute("dateTime", new Date(markdownReview.finishedAt!).toISOString());
    expect(reviewDetails.querySelector("time")?.textContent).toMatch(/\d{2}\.\d{2}\.\d{4}/);
    const aiConfiguration = within(reviewDetails).getByLabelText("AI configuration used for this review");
    expect(aiConfiguration).toHaveTextContent("Codex CLI");
    expect(aiConfiguration).toHaveTextContent("example-review-model");
    expect(aiConfiguration).toHaveTextContent("AI provider: Codex CLI");
    expect(aiConfiguration).toHaveTextContent("Reasoning: high");
    expect(aiConfiguration).toHaveTextContent("Mode: Fast");
    fireEvent.click(within(dialog).getByRole("button", { name: "Show review details" }));
    expect(screen.getByText("Coordinates an example background refresh lifecycle.")).toHaveClass("text-foreground");
    expect(screen.getByText("The change can lose data when the retry races with shutdown.")).toHaveClass("text-foreground");
    expect(dialog).toHaveTextContent("AI comments");
    expect(screen.getByText("Check shutdown order").tagName).toBe("STRONG");
    expect(screen.getByText("Check shutdown order").closest("li")?.parentElement?.tagName).toBe("UL");
    const listItem = within(dialog).getByText(/^Check the timer/).closest("li");
    expect(listItem?.parentElement?.tagName).toBe("OL");
    expect(listItem?.querySelectorAll("br")).toHaveLength(1);
    const explanation = within(dialog).getByText(/^First explanation line/);
    expect(explanation.tagName).toBe("P");
    expect(explanation.querySelectorAll("br")).toHaveLength(2);
    expect(explanation).not.toHaveClass("whitespace-pre-wrap");
    expect(within(dialog).getByText("Separate explanation paragraph").tagName).toBe("P");
    const codeExample = within(dialog).getByText('retry(item, "v1")');
    expect(codeExample.tagName).toBe("CODE");
    expect(codeExample).toHaveClass("language-kotlin");
    expect(codeExample.parentElement?.tagName).toBe("PRE");
    expect(within(dialog).getByRole("table")).toHaveTextContent("Version");
    expect(within(dialog).getByText("Replace").tagName).toBe("DEL");
    expect(within(dialog).getByRole("checkbox")).toBeChecked();
    expect(screen.queryByText("Blocker (0)")).not.toBeInTheDocument();
    expect(screen.getByText("High (1)").closest("details")).toHaveAttribute("open");
    expect(screen.getByText("Medium (1)").closest("details")).toHaveAttribute("open");
    expect(screen.getByText("Low (1)").closest("details")).toHaveAttribute("open");
    const findingLocation = screen.getByRole("link", { name: "src/retry.ts:42" });
    expect(findingLocation).toHaveAttribute("href", `${pullRequests[0].url}/diff#src/retry.ts?t=42`);
    expect(findingLocation).toHaveAttribute("target", "_blank");
    expect(findingLocation).toHaveClass("text-sm", "font-medium", "font-mono", "text-primary");
    expect(findingLocation.querySelector("wbr")).toBeInTheDocument();
    expect(within(findingLocation).getByText("retry.ts:42")).toHaveClass("inline-block");
    expect(screen.getByRole("link", { name: "src/timeout.ts:18" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "src/logging.ts:7" })).toBeInTheDocument();
    expect(screen.getByText("Guard this operation before retrying.")).toBeInTheDocument();
    expect(screen.getByText("High (1)").closest("summary")).toHaveClass("text-destructive", "bg-destructive/10");
    const mediumSection = screen.getByText("Medium (1)").closest("details");
    expect(mediumSection).toHaveClass("border-warning/40");
    expect(mediumSection?.querySelector("summary")).toHaveClass("bg-warning/10", "text-warning");
    expect(mediumSection?.querySelector("summary")?.nextElementSibling).toHaveClass("bg-background", "text-foreground");
    const publishButton = screen.getByRole("button", { name: "Publish comment for src/retry.ts" });
    await waitFor(() => expect(publishButton).not.toBeDisabled());
    expect(publishButton).toHaveClass("app-action-text", "h-9");
    expect(publishButton.parentElement).toHaveClass("flex", "items-center", "gap-2");
    expect(publishButton).toHaveAttribute("data-action-tone", "neutral");
    expect(publishButton).toHaveAttribute("data-tooltip", "Publish");
    expect(publishButton).toHaveTextContent("Publish");
    expect(screen.getAllByRole("button", { name: /Publish comment for/ })).toHaveLength(3);
    const openInBrowser = screen.getByRole("link", { name: "Open in browser" });
    expect(openInBrowser).toHaveAttribute("href", pullRequests[0].url);
    expect(openInBrowser).toHaveAttribute("data-tooltip", "Open in browser");
    expect(openInBrowser).toHaveClass("app-icon-button", "size-7");
    expect(openInBrowser.parentElement).toContainElement(screen.getByRole("heading", { name: "AI review results" }));
    expect(screen.getByRole("button", { name: "Re-run review" })).toHaveClass("app-action-text", "h-9");
    expect(openInBrowser).toHaveTextContent("");
    fireEvent.keyDown(publishButton, { key: "ArrowDown" });
    expect(publishCommentMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit and send…" }));
    const commentDialog = await screen.findByRole("dialog", { name: "Edit review comment" });
    expect(within(commentDialog).getByLabelText("Review comment")).toHaveValue("Guard this operation before retrying.");
    fireEvent.change(within(commentDialog).getByLabelText("Review comment"), {
      target: { value: "Guard this operation before retrying before the next attempt." },
    });
    fireEvent.click(within(commentDialog).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(publishCommentMock).toHaveBeenCalledWith(
      expect.objectContaining({ integrationId: "bitbucket-1", pullRequestId: "7", latestCommit: "commit-7" }),
      { ...markdownReview.result!.comments[0], comment: "Guard this operation before retrying before the next attempt." },
    ));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit review comment" })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Publish comment for src/retry.ts" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Published")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Existing comment for src/retry.ts" })).toHaveAttribute("href", `${pullRequests[0].url}/overview?commentId=11`);
    const nextPublishButton = screen.getByRole("button", { name: "Publish comment for src/timeout.ts" });
    fireEvent.keyDown(nextPublishButton, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send as is" }));
    await waitFor(() => expect(publishCommentMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ pullRequestId: "7", latestCommit: "commit-7" }),
      markdownReview.result!.comments[1],
    ));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Publish comment for src/timeout.ts" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Re-run review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Needs work" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Needs work" }).querySelector("svg")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Approve" })).toHaveClass("text-foreground", "hover:text-success");
    expect(screen.getByRole("button", { name: "Approve" }).querySelector("svg")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(setDecisionMock).toHaveBeenCalledWith(expect.objectContaining({ integrationId: "bitbucket-1", pullRequestId: "7", latestCommit: "commit-7" }), "approve"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "AI review results" })).not.toBeInTheDocument());
    const firstCard = screen.getByRole("heading", { name: "Example pull request" }).closest("[class*='border-l-']");
    expect(firstCard?.querySelector('[aria-label="Approved"]')).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "AI review results" }));
    const reopenedDialog = await screen.findByRole("dialog", { name: "AI review results" });
    fireEvent.click(within(reopenedDialog).getByRole("button", { name: "Re-run review" }));
    await waitFor(() => expect(startReviewMock).toHaveBeenCalledWith(expect.objectContaining({ pullRequestId: "7", activity: "read" })));
    expect(await screen.findByRole("button", { name: "AI review…" })).toBeDisabled();
  });

  it("publishes independent AI comments concurrently without clearing another comment's editor", async () => {
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: completedReview }, pullRequests[1]],
    });
    const publications = new Map<string, (value: { commentId: number }) => void>();
    publishCommentMock.mockImplementation((_pullRequest, comment) => new Promise((resolve) => {
      publications.set(comment.file, resolve);
    }));
    await renderFlatPage();
    fireEvent.click(await screen.findByRole("button", { name: "AI review results" }));
    const first = await screen.findByRole("button", { name: "Publish comment for src/retry.ts" });
    await waitFor(() => expect(first).toBeEnabled());
    fireEvent.keyDown(first, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send as is" }));
    await waitFor(() => expect(first).toBeDisabled());
    const second = screen.getByRole("button", { name: "Publish comment for src/timeout.ts" });
    expect(second).toBeEnabled();
    fireEvent.keyDown(second, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send as is" }));
    await waitFor(() => expect(publishCommentMock).toHaveBeenCalledTimes(2));
    expect(first).toBeDisabled();
    expect(second).toBeDisabled();
    const third = screen.getByRole("button", { name: "Publish comment for src/logging.ts" });
    expect(third).toBeEnabled();
    fireEvent.keyDown(third, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit and send…" }));
    const editor = await screen.findByRole("dialog", { name: "Edit review comment" });
    fireEvent.change(within(editor).getByLabelText("Review comment"), { target: { value: "Example revised finding." } });
    publications.get("src/timeout.ts")!({ commentId: 21 });
    await waitFor(() => expect(second).not.toBeInTheDocument());
    expect(first).toBeDisabled();
    expect(within(editor).getByLabelText("Review comment")).toHaveValue("Example revised finding.");
    expect(within(editor).getByRole("button", { name: "Send" })).toBeEnabled();
    publications.get("src/retry.ts")!({ commentId: 22 });
    await waitFor(() => expect(first).not.toBeInTheDocument());
    expect(within(editor).getByLabelText("Review comment")).toHaveValue("Example revised finding.");
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    expect(screen.getAllByText("Published")).toHaveLength(2);
  });

  it("links a covered finding and publishes a missing clarification as a reply", async () => {
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: completedReview }, pullRequests[1]],
    });
    let finishComparison!: (value: { matches: PullRequestCommentMatch[] }) => void;
    getCommentMatchesMock.mockImplementation(() => new Promise((resolve) => { finishComparison = resolve; }));
    let finishPublication!: (value: { commentId: number }) => void;
    publishCommentMock.mockImplementation(() => new Promise((resolve) => { finishPublication = resolve; }));
    publishCommentMock.mockRejectedValueOnce(new Error("Discussion changed"));
    await renderFlatPage();
    fireEvent.click(await screen.findByRole("button", { name: "AI review results" }));
    for (const comment of completedReview.result!.comments) {
      expect(screen.getByRole("status", { name: `Comment status for ${comment.file}` })).toHaveTextContent("Checking…");
      expect(screen.queryByRole("button", { name: `Publish comment for ${comment.file}` })).not.toBeInTheDocument();
    }
    finishComparison({ matches: [
      { index: 1, commentId: 11, coverage: "full", addition: "" },
      { index: 0, commentId: 12, parentCommentId: 11, coverage: "partial", addition: "Wait for pending requests before shutdown." },
    ] });
    const existing = await screen.findByRole("link", { name: "Existing comment for src/timeout.ts" });
    expect(screen.getByRole("status", { name: "Comment status for src/timeout.ts" })).toHaveTextContent("Already discussed");
    expect(screen.getByRole("status", { name: "Comment status for src/retry.ts" })).toHaveTextContent("Partially covered");
    expect(screen.getByRole("button", { name: "Publish comment for src/logging.ts" })).toBeEnabled();
    expect(existing).toHaveAttribute("href", `${pullRequests[0].url}/overview?commentId=11`);
    expect(screen.queryByRole("button", { name: "Publish comment for src/timeout.ts" })).not.toBeInTheDocument();
    const duplicateStatus = screen.getByRole("status", { name: "Comment status for src/timeout.ts" });
    expect(duplicateStatus).toHaveAttribute("data-tooltip", "An existing discussion already fully covers this finding.");
    expect(screen.queryByText("An existing discussion already fully covers this finding.")).not.toBeInTheDocument();
    const duplicateCard = existing.closest("li")!;
    expect(duplicateCard.lastElementChild).toContainElement(duplicateStatus);
    expect(existing.parentElement).toHaveClass("mr-auto");
    expect(existing.nextElementSibling).toBe(duplicateStatus);
    expect(duplicateCard.lastElementChild).toContainElement(existing);
    expect(duplicateCard.firstElementChild).toContainElement(screen.getByRole("link", { name: "src/timeout.ts:18" }));
    const partialStatus = screen.getByRole("status", { name: "Comment status for src/retry.ts" });
    expect(within(partialStatus.closest("li")!).getByText("An existing discussion partially covers this finding. You can publish the missing clarification as a reply.")).toBeInTheDocument();
    expect(partialStatus.closest("li")!.lastElementChild).toContainElement(screen.getByRole("link", { name: "Existing comment for src/retry.ts" }));
    expect(screen.getByRole("link", { name: "Existing comment for src/retry.ts" })).toHaveAttribute("href", `${pullRequests[0].url}/overview?commentId=12`);
    const publishClarification = screen.getByRole("button", { name: "Publish comment for src/retry.ts" });
    expect(publishClarification).toHaveClass("app-action-text", "h-9");
    expect(publishClarification).toHaveAttribute("data-action-tone", "neutral");
    expect(publishClarification).toHaveAttribute("data-tooltip", "Publish clarification");
    expect(publishClarification).toHaveTextContent("Publish clarification");
    expect(publishClarification.querySelector(".lucide-send")).toBeInTheDocument();
    fireEvent.click(publishClarification);
    const editor = await screen.findByRole("dialog", { name: "Publish clarification" });
    expect(within(editor).getByLabelText("Review comment")).toHaveValue("Wait for pending requests before shutdown.");
    expect(publishCommentMock).not.toHaveBeenCalled();
    getCommentMatchesMock.mockResolvedValue({ matches: [
      { index: 1, commentId: 11, coverage: "full", addition: "" },
      { index: 0, commentId: 22, parentCommentId: 21, coverage: "partial", addition: "Wait for pending requests before shutdown." },
    ] });
    fireEvent.click(within(editor).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(publishCommentMock).toHaveBeenCalledWith(expect.objectContaining({ pullRequestId: "7" }), {
      ...completedReview.result!.comments[0], comment: "Wait for pending requests before shutdown.", parentCommentId: 11,
    }));
    await waitFor(() => expect(within(editor).getByRole("button", { name: "Send" })).toBeDisabled());
    expect(within(editor).getByText("The matching discussion changed. Cancel this editor and reopen the comment action to review and confirm the updated destination.")).toBeInTheDocument();
    expect(within(editor).getByLabelText("Review comment")).toHaveValue("Wait for pending requests before shutdown.");
    expect(publishCommentMock).toHaveBeenCalledTimes(1);
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish comment for src/retry.ts" }));
    const updatedEditor = await screen.findByRole("dialog", { name: "Publish clarification" });
    fireEvent.click(within(updatedEditor).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(publishCommentMock).toHaveBeenLastCalledWith(expect.objectContaining({ pullRequestId: "7" }), {
      ...completedReview.result!.comments[0], comment: "Wait for pending requests before shutdown.", parentCommentId: 21,
    }));
    expect(screen.getAllByText("Publishing…")).toHaveLength(1);
    expect(screen.getByText("Publishing…").closest("button")).toHaveAttribute("aria-label", "Publish comment for src/retry.ts");
    finishPublication({ commentId: 13 });
    await waitFor(() => expect(screen.getByRole("status", { name: "Comment status for src/retry.ts" })).toHaveTextContent("Published"));
    expect(screen.queryByRole("button", { name: "Publish comment for src/retry.ts" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Published")).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Existing comment for src/retry.ts" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Existing comment for src/retry.ts" })).toHaveAttribute("href", `${pullRequests[0].url}/overview?commentId=13`);
    const publishedCard = screen.getByRole("status", { name: "Comment status for src/retry.ts" }).closest("li")!;
    expect(within(publishedCard).queryByText("An existing discussion partially covers this finding. You can publish the missing clarification as a reply.")).not.toBeInTheDocument();
    expect(getCommentMatchesMock).toHaveBeenCalledWith(expect.objectContaining({
      integrationId: "bitbucket-1", projectKey: "DEMO", repositorySlug: "sample-repository",
      pullRequestId: "7", comments: completedReview.result!.comments,
    }));
  });

  it("updates the list decision when needs work is submitted", async () => {
    const needsWorkStatus = { integrationId: "bitbucket-1", pullRequestId: "7", myDecision: "needs_work" as const };
    setDecisionMock.mockResolvedValue(needsWorkStatus);
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: completedReview }, pullRequests[1]],
    });

    await renderFlatPage();
    fireEvent.click(await screen.findByRole("button", { name: "AI review results" }));
    fireEvent.click(screen.getByRole("button", { name: "Needs work" }));

    await waitFor(() => expect(setDecisionMock).toHaveBeenCalledWith(expect.objectContaining({ pullRequestId: "7" }), "needs_work"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "AI review results" })).not.toBeInTheDocument());
    const firstCard = screen.getByRole("heading", { name: "Example pull request" }).closest("[class*='border-l-']");
    expect(firstCard?.querySelector('[aria-label="Needs work"]')).toBeInTheDocument();
  });

  it("disables AI review when no AI provider is selected", async () => {
    getAiSettingsMock.mockResolvedValueOnce({
      ...aiSettingsConnected,
      settings: { ...aiSettingsConnected.settings, provider: null },
    });
    await renderFlatPage();
    await screen.findByRole("heading", { name: "Example pull request" });

    expect(screen.getAllByRole("button", { name: "Start AI review" })[0]).toBeDisabled();
  });

  it("does not keep a saved review result after the PR commit changes", async () => {
    listMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], review: completedReview }, pullRequests[1]],
    });
    refreshMyPullRequestsMock.mockResolvedValueOnce({
      ...firstPage,
      values: [{ ...pullRequests[0], latestCommit: "commit-9" }, pullRequests[1]],
    });
    await renderFlatPage();
    await screen.findByRole("button", { name: "AI review results" });

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Start AI review" })[0]).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "AI review results" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Start AI review" })[0]).not.toBeDisabled();
  });
});

import type { TeamMember } from "./planning";
import type { AiProviderId, AiReasoning } from "./settings";

export interface DailyIssueTransition {
  id: string;
  name: string;
  toStatus: string;
  requiresFields: boolean;
}

export interface DailySubtask {
  id: string;
  key: string;
  summary: string;
  status: string;
  statusCategory?: string;
  storyPoints?: number;
  statusTransitionAt?: string;
  assigneeAccountId?: string;
  assigneeDisplayName?: string;
  issueType: string;
  parentIssueKey?: string;
  url: string;
  parentUrl?: string;
}

export interface DailySprint {
  id: string;
  name: string;
  state: string;
  startDate?: string | null;
  endDate?: string | null;
}

export interface DailySprintScopeIssue {
  key: string;
  summary: string;
  status: string | null;
  statusCategory?: string | null;
  storyPoints: number | null;
  addedAfterStart: boolean;
}

export interface DailySprintStats {
  availability: "available" | "partial" | "unavailable";
  originalTaskCount: number | null;
  completedOriginalTaskCount: number | null;
  originalStoryPoints: number | null;
  completedOriginalStoryPoints: number | null;
  addedTaskCount: number | null;
  completedAddedTaskCount: number | null;
  addedStoryPoints: number | null;
  completedAddedStoryPoints: number | null;
  scopeAvailability: "available" | "partial" | "unavailable";
  issuesWithIncompleteScopeHistory: string[];
  issuesWithUnavailableStatus: string[];
  issuesWithoutScopeStoryPoints: string[];
  scopeIssues: DailySprintScopeIssue[];
  statusBreakdown: {
    category: "todo" | "inProgress" | "done" | "unknown";
    taskCount: number;
    storyPoints: number | null;
  }[];
  issuesWithoutStoryPoints: string[];
}

export interface DailyMyTasksDto {
  managedProjectId: string;
  projectName: string;
  projectKey: string;
  selectedSprintId: string;
  selectedSprintName: string;
  sprintBoardUrl: string;
  currentUserAccountId: string | null;
  currentUserMember: TeamMember | null;
  sprints: DailySprint[];
  subtasks: DailySubtask[];
}

export interface DailyTeamWorkspaceDto {
  managedProjectId: string;
  projectName: string;
  projectKey: string;
  selectedSprintId: string;
  selectedSprintName: string;
  sprintBoardUrl: string;
  sprintBoardUrlsByAssignee: Record<string, string>;
  sprints: DailySprint[];
  members: TeamMember[];
  subtasks: DailySubtask[];
}

export interface DailySprintStatsDto extends DailySprintStats {}

export interface DailySprintStatsProgressEvent {
  requestId: string;
  managedProjectId: string;
  sprintId: string;
  phase: string;
  completed: number;
  total: number;
}

export interface DailyWorkspace {
  managedProjectId: string;
  projectName: string;
  projectKey: string;
  selectedSprintId: string;
  selectedSprintName: string;
  sprintBoardUrl: string;
  sprintBoardUrlsByAssignee: Record<string, string>;
  sprints: DailySprint[];
  members: TeamMember[];
  subtasks: DailySubtask[];
  currentUserAccountId?: string | null;
  currentUserMember?: TeamMember | null;
  sprintStats: DailySprintStats;
}

export interface DailyPresenterState {
  workspace: DailyWorkspace;
  selectedMemberId: string;
}

export interface BitbucketProject {
  integrationId: string;
  projectKey: string;
  projectName: string;
}

export interface BitbucketRepository {
  integrationId: string;
  projectKey: string;
  projectName: string;
  repositorySlug: string;
  repositoryName: string;
}

export interface BitbucketUser {
  integrationId: string;
  name?: string;
  displayName?: string;
  slug?: string;
}

export interface PullRequestReviewSettings {
  filterMode: "allow" | "deny";
  projectBlacklist: string[];
  projectWhitelist: string[];
  repositoryBlacklist: string[];
  creatorBlacklist: string[];
  repositoryWhitelist: string[];
  creatorWhitelist: string[];
  autoReviewEnabled: boolean;
  authoredAutoReviewEnabled: boolean;
}

export type MyPullRequestDecision = "approved" | "needs_work" | "not_reviewed";
export type ReviewInstructionScope = "project" | "repository" | "author";
export interface ReviewInstructionRule {
  integrationId: string;
  scope: ReviewInstructionScope;
  externalId: string;
  label: string;
  mode: "replace" | "append";
  instructions: string;
}

export type PullRequestReviewStatus = "running" | "completed" | "failed";
export type PullRequestReviewVerdict = "ok" | "needs_changes";
export type PullRequestReviewSeverity = "blocker" | "high" | "medium" | "low";

export interface PullRequestReviewComment {
  severity: PullRequestReviewSeverity;
  file: string;
  line: number | null;
  comment: string;
}

export interface PullRequestReviewResult {
  verdict: PullRequestReviewVerdict;
  description: string;
  summary: string;
  comments: PullRequestReviewComment[];
}

export interface PullRequestReviewExecution {
  waitTimeoutSeconds?: number | null;
  arbitration?: { reviewCount: number; arbiter: PullRequestReviewExecution } | null;
  instructionsHash?: string | null;
  provider: AiProviderId;
  providerName: string;
  providerInstanceId: string | null;
  model: string;
  reasoning: AiReasoning | null;
  mode: "normal" | "fast" | null;
}

export interface PullRequestReviewState {
  arbitrationProgress?: {
    stage: "reviewing" | "grouping" | "final";
    completed: number;
    total: number;
  } | null;
  progress?: { phase: "queued" | "waiting_quota"; retryAt: number | null } | null;
  instructionsChanged?: boolean;
  runId: string;
  status: PullRequestReviewStatus;
  reviewedCommit: string | null;
  result: PullRequestReviewResult | null;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
  execution?: PullRequestReviewExecution | null;
}

export interface PullRequestReviewChangedEvent {
  key: string;
  review: PullRequestReviewState;
}

export interface ReviewCommentDiscussionScope extends PullRequestReviewStateRequest {
  runId: string;
}

export type ReviewCommentDecision = "original" | "revised" | "dismissed";

export interface ReviewCommentAssessment {
  verdict: "kept" | "revised" | "withdrawn" | "insufficient_context";
  explanation: string;
  comment: string | null;
}

export interface ReviewCommentDiscussion {
  index: number;
  revision: number;
  turns: { message: string; assessment: ReviewCommentAssessment | null }[];
  decision: "undecided" | ReviewCommentDecision;
  reason: string;
  appliedComment: string | null;
}

export interface PullRequestCommentMatchesRequest extends PullRequestReviewStateRequest {
  comments: PullRequestReviewComment[];
}

export interface PullRequestPublishableComment extends PullRequestReviewComment {
  parentCommentId?: number;
}

export interface PullRequestCommentMatch {
  index: number;
  commentId: number;
  coverage: "full" | "partial";
  addition: string;
  parentCommentId?: number | null;
}

export interface PullRequestCommentMatches {
  matches: PullRequestCommentMatch[];
}

export interface PullRequestReviewStateRequest {
  authorAccountName?: string | null;
  integrationId: string;
  projectKey: string;
  repositorySlug: string;
  pullRequestId: string;
  latestCommit?: string;
}

export interface PullRequestReviewSummary {
  approved: number;
  needsWork: number;
  comments: number;
}

export interface MyPullRequest {
  discussion?: PullRequestDiscussionStatus;
  authorAccountName?: string | null;
  integrationId: string;
  pullRequestId: string;
  title: string;
  state: string;
  repositorySlug: string;
  repositoryName: string;
  projectKey: string;
  sourceBranch: string;
  targetBranch: string;
  authorDisplayName: string;
  authorAvatarUrl?: string;
  updatedDate?: number;
  latestCommit?: string;
  url?: string;
  myDecision: MyPullRequestDecision;
  activity: "new" | "updated" | "read";
  reviewSummary?: PullRequestReviewSummary;
  needsAction?: boolean;
  review?: PullRequestReviewState;
}

export interface PullRequestDiscussionChange {
  revision: number;
  commentId: number;
  kind: "reply" | "mention" | "resolved" | "reopened";
  actor: string | null;
  updatedAt: number | null;
}

export interface PullRequestDiscussionStatus {
  revision: number;
  changes: PullRequestDiscussionChange[];
}

export interface PullRequestUnreadCounts {
  reviewer: number;
  authored: number;
}

export interface PullRequestUnreadCountsRequest {
  reviewerPendingOnly: boolean;
  authoredNeedsActionOnly: boolean;
}

export interface MyPullRequestPage {
  values: MyPullRequest[];
  total?: number;
  nextStart?: number;
  hasMore: boolean;
  lastUpdatedAt?: number;
}

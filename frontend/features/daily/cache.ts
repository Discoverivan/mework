import type { DailyMyTasksDto, DailySprintStatsDto, DailySprintStatsProgressEvent, DailyTeamWorkspaceDto, DailyWorkspace, DailySubtask } from "@/shared/contracts/developer";
import type { ManagedProject } from "@/shared/contracts/planning";
import { listManagedProjects } from "../planning/api";
import { loadDailyMyTasks, loadDailySprintStats, loadDailyTeamWorkspace } from "./api";
import { APP_EVENT, subscribeAppEvent } from "@/app/app-events";
import { readUpdatedTeamMembers } from "../planning/team-members-state";

const key = (projectId: string, sprintId = "") => `${projectId}:${sprintId}`;

function createWorkspaceCache<T extends DailyMyTasksDto | DailyTeamWorkspaceDto>(
  fetchWorkspace: (projectId: string, sprintId?: string) => Promise<T>,
  prepare: (workspace: T, projectId: string) => T = (workspace) => workspace,
) {
  const entries = new Map<string, T>();
  const requests = new Map<string, Promise<T>>();

  function load(projectId: string, sprintId?: string, force = false): Promise<T> {
    const cacheKey = key(projectId, sprintId);
    const cached = entries.get(cacheKey);
    if (!force && cached) return Promise.resolve(cached);

    return dedupe(requests, cacheKey, async () => {
      const loaded = await fetchWorkspace(projectId, sprintId);
      const workspace = prepare(loaded, projectId);
      // A request for the current sprint also serves its explicit sprint ID.
      entries.set(key(projectId, workspace.selectedSprintId), workspace);
      entries.set(cacheKey, workspace);
      return workspace;
    });
  }

  function updateTask(workspace: DailyWorkspace, task: DailySubtask) {
    for (const [cacheKey, cached] of entries) {
      if (cached.managedProjectId !== workspace.managedProjectId || cached.selectedSprintId !== workspace.selectedSprintId) continue;
      const subtasks = cached.subtasks.map((item) => item.key === task.key ? task : item);
      entries.set(cacheKey, { ...cached, subtasks });
    }
  }

  return {
    entries,
    load,
    read: (projectId: string, sprintId?: string) => entries.get(key(projectId, sprintId)),
    updateTask,
    clear() {
      entries.clear();
      requests.clear();
    },
  };
}

const myTasksCache = createWorkspaceCache(loadDailyMyTasks);
const teamCache = createWorkspaceCache(loadDailyTeamWorkspace, (workspace, projectId) => {
  const members = readUpdatedTeamMembers(projectId);
  return members ? { ...workspace, members } : workspace;
});

const statsCache = new Map<string, DailySprintStatsDto>();
const statsProgressCache = new Map<string, DailySprintStatsProgressEvent>();
const statsRequests = new Map<string, Promise<DailySprintStatsDto>>();
const statsRequestIds = new Map<string, string>();
let managedProjectsCache: ManagedProject[] | undefined;
let projectsRequest: Promise<ManagedProject[]> | undefined;
let prefetchRequest: Promise<void> | undefined;

subscribeAppEvent(APP_EVENT.teamMembersChanged, ({ managedProjectId, members }) => {
  for (const [cacheKey, workspace] of teamCache.entries) {
    if (workspace.managedProjectId === managedProjectId) teamCache.entries.set(cacheKey, { ...workspace, members });
  }
});
subscribeAppEvent(APP_EVENT.dailySprintStatsProgress, (progress) => {
  if (statsRequestIds.get(key(progress.managedProjectId, progress.sprintId)) === progress.requestId) {
    statsProgressCache.set(key(progress.managedProjectId, progress.sprintId), progress);
  }
});

export function refreshManagedProjectsCache(): Promise<ManagedProject[]> {
  if (projectsRequest) return projectsRequest;
  const request = listManagedProjects().then((projects) => {
    writeManagedProjectsCache(projects);
    return projects;
  }).finally(() => { if (projectsRequest === request) projectsRequest = undefined; });
  projectsRequest = request;
  return request;
}

function dedupe<T>(requests: Map<string, Promise<T>>, cacheKey: string, run: () => Promise<T>): Promise<T> {
  const current = requests.get(cacheKey);
  if (current) return current;
  const request = run().finally(() => { if (requests.get(cacheKey) === request) requests.delete(cacheKey); });
  requests.set(cacheKey, request);
  return request;
}

export const loadMyTasks = myTasksCache.load;
export const loadTeamWorkspace = teamCache.load;
export const readMyTasksCache = myTasksCache.read;
export const readTeamWorkspaceCache = teamCache.read;

export function loadSprintStats(projectId: string, sprintId: string, force = false): Promise<DailySprintStatsDto> {
  const cacheKey = key(projectId, sprintId);
  if (!force && statsCache.has(cacheKey)) return Promise.resolve(statsCache.get(cacheKey)!);
  return dedupe(statsRequests, cacheKey, async () => {
    const requestId = crypto.randomUUID();
    statsRequestIds.set(cacheKey, requestId);
    statsProgressCache.set(cacheKey, { requestId, managedProjectId: projectId, sprintId, phase: "starting", completed: 0, total: 0 });
    const stats = await loadDailySprintStats(projectId, sprintId, requestId);
    statsCache.set(cacheKey, stats);
    statsProgressCache.delete(cacheKey);
    return stats;
  });
}

export function writeTeamWorkspaceCache(workspace: DailyTeamWorkspaceDto): void {
  teamCache.entries.set(key(workspace.managedProjectId, workspace.selectedSprintId), workspace);
}
export function readSprintStatsCache(projectId: string, sprintId: string): DailySprintStatsDto | undefined {
  return statsCache.get(key(projectId, sprintId));
}
export function readSprintStatsProgress(projectId: string, sprintId: string): DailySprintStatsProgressEvent | undefined {
  return statsProgressCache.get(key(projectId, sprintId));
}

export function prefetchDailyWorkspaces(integrationIds: string[]): Promise<void> {
  if (prefetchRequest) return prefetchRequest;
  const request = refreshManagedProjectsCache().then(async (projects) => {
    for (const project of projects) {
      if (integrationIds.includes(project.integrationId)) await loadMyTasks(project.id).catch(() => undefined);
    }
  }).finally(() => { if (prefetchRequest === request) prefetchRequest = undefined; });
  prefetchRequest = request;
  return request;
}

export function readManagedProjectsCache(): ManagedProject[] | undefined { return managedProjectsCache?.slice(); }
export function writeManagedProjectsCache(projects: ManagedProject[]): void { managedProjectsCache = projects.slice(); }

// Update only loaded resources: My Tasks must never seed an incomplete team cache.
export function updateDailyTaskCache(workspace: DailyWorkspace, task: DailySubtask): void {
  myTasksCache.updateTask(workspace, task);
  teamCache.updateTask(workspace, task);
}

export function clearDailyWorkspaceCacheForTests(): void {
  myTasksCache.clear(); teamCache.clear(); statsCache.clear(); statsProgressCache.clear();
  statsRequests.clear(); statsRequestIds.clear();
  managedProjectsCache = undefined; projectsRequest = undefined; prefetchRequest = undefined;
}

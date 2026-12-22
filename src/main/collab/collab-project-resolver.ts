// Finds the Project a worktree or a bot belongs to, and the folders its paths are relative to.
import { homedir } from 'node:os'
import type { CollabPathRoots } from '../../shared/collab/collab-redaction'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import type { Project } from '../../shared/project/project-types'
import { projectMatchesRepo } from '../../shared/project/project-repo-match'
import type { Repo } from '../../shared/repository/repo-types'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'

export type CollabProject = Pick<Project, 'id' | 'displayName' | 'sourceRepoIds'>

export type CollabProjectStore = {
  getRepo: (
    repoId: string
  ) => Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'> | undefined
  getProjects?: () => CollabProject[]
}

/** Null for a folder outside every Project, and for a checkout on another machine: consensus is
 *  kept on this computer only. */
export function projectOfWorktree(
  store: CollabProjectStore,
  worktreeId: string
): CollabProject | null {
  const parts = splitWorktreeIdForFilesystem(worktreeId)
  const repo = parts ? store.getRepo(parts.repoId) : undefined
  if (!repo || getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID) {
    return null
  }
  return store.getProjects?.().find((project) => projectMatchesRepo(project, repo.id)) ?? null
}

export function projectById(store: CollabProjectStore, projectId: string): CollabProject | null {
  return store.getProjects?.().find((project) => project.id === projectId) ?? null
}

/** `worktreeIds` add the checkouts in use, which can live outside the repository's own folder. */
export function collabPathRoots(
  store: CollabProjectStore,
  projectId: string,
  worktreeIds: readonly string[] = []
): CollabPathRoots {
  const repoPaths = (projectById(store, projectId)?.sourceRepoIds ?? [])
    .map((repoId) => store.getRepo(repoId)?.path)
    .filter((path): path is string => path !== undefined)
  const worktreePaths = worktreeIds
    .map((worktreeId) => splitWorktreeIdForFilesystem(worktreeId)?.worktreePath)
    .filter((path): path is string => path !== undefined)
  return { homeDir: homedir(), repoRoots: [...new Set([...worktreePaths, ...repoPaths])] }
}

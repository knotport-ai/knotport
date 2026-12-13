import { getRepoExecutionHostId, type ExecutionHostId } from '../execution-host/execution-host'
import type { Project } from '../project/project-types'
import type { Repo } from '../repository/repo-types'
import type { BotGroup } from './bot-group-record-schema'
import type { Bot } from './bot-record-schemas'

export type LinkedRepoSource = 'project' | 'direct'

export type ResolvedLinkedRepo = {
  repo: Repo
  executionHostId: ExecutionHostId
  isRemote: boolean
  /** 'project' when inherited from `bot.projectId`; 'direct' when toggled via `skillProjects` or `group.linkedRepoIds`. */
  source: LinkedRepoSource
  /** True when the repo is also present in direct `skillProjects` / `linkedRepoIds` and can be unlinked directly. */
  canUnlinkDirect: boolean
}

export type ResolvedBotLinkedRepos = {
  entries: readonly ResolvedLinkedRepo[]
  repos: readonly Repo[]
  projectRepoIds: ReadonlySet<string>
  directRepoIds: readonly string[]
}

export function resolveBotLinkedRepos(args: {
  bot?: Pick<Bot, 'projectId' | 'skillProjects'> | null
  group?: Pick<BotGroup, 'linkedRepoIds'> | null
  projects?: readonly Project[]
  repos: readonly Repo[]
}): ResolvedBotLinkedRepos {
  const { bot, group, projects = [], repos } = args
  const repoById = new Map<string, Repo>()
  for (const repo of repos) {
    repoById.set(repo.id, repo)
  }

  const projectRepoIds = new Set<string>()
  const projectId = bot?.projectId?.trim()
  if (projectId) {
    const project = projects.find((entry) => entry.id === projectId)
    if (project) {
      for (const id of project.sourceRepoIds) {
        if (id) {
          projectRepoIds.add(id)
        }
      }
      for (const member of project.members ?? []) {
        const id = member.repoId?.trim()
        if (id) {
          projectRepoIds.add(id)
        }
      }
    }
  }

  const rawDirectIds = bot ? (bot.skillProjects ?? []) : (group?.linkedRepoIds ?? [])
  const directRepoIds = [...new Set(rawDirectIds.filter((id) => id.length > 0))]
  const directSet = new Set(directRepoIds)

  const orderedIds = [...new Set([...projectRepoIds, ...directRepoIds])]
  const entries: ResolvedLinkedRepo[] = []
  for (const id of orderedIds) {
    const repo = repoById.get(id)
    if (!repo) {
      continue
    }
    const executionHostId = getRepoExecutionHostId(repo)
    const fromProject = projectRepoIds.has(id)
    entries.push({
      repo,
      executionHostId,
      isRemote: executionHostId !== 'local',
      source: fromProject ? 'project' : 'direct',
      canUnlinkDirect: directSet.has(id) && !fromProject
    })
  }

  return {
    entries,
    repos: entries.map((entry) => entry.repo),
    projectRepoIds,
    directRepoIds
  }
}

export function toggleDirectLinkedRepoId(
  currentIds: readonly string[] | undefined,
  repoId: string,
  maxCount = 20
): string[] {
  const unique = [...new Set((currentIds ?? []).filter((id) => id.length > 0))]
  if (unique.includes(repoId)) {
    return unique.filter((id) => id !== repoId)
  }
  if (unique.length >= maxCount) {
    return unique
  }
  return [...unique, repoId]
}

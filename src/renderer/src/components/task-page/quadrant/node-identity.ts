import type { Bot, BotAgent } from '../../../../../shared/bot-types'
import { isBotAgent } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { ScheduleRow } from '../../../../../shared/orchestration/scheduler'
import { getRepoIdFromWorktreeId } from '../../../../../shared/worktree/id'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'
import type { TaskBoardItem } from '../board/task-board-items'

export type NodeIdentity = {
  /** The project the task's work happens in, when its records name one. */
  repo: Repo | null
  /** The bot that owns the task. */
  bot: Bot | null
  /** The agent running, or last assigned to, the task's worker. */
  agent: BotAgent | null
}

function repoOfWorktree(repos: readonly Repo[], worktreeId: string | null | undefined) {
  if (!worktreeId) {
    return null
  }
  const repoId = getRepoIdFromWorktreeId(worktreeId)
  return repos.find((repo) => repo.id === repoId) ?? null
}

/** `owner/name` from a PR reference or a GitHub web address. */
function repositorySlug(reference: string): string | null {
  const web = /github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?]|$)/i.exec(reference)
  if (web) {
    return `${web[1]}/${web[2]}`.toLowerCase()
  }
  const short = /^([\w.-]+)\/([\w.-]+)[#!]\d+$/.exec(reference)
  return short ? `${short[1]}/${short[2]}`.toLowerCase() : null
}

function repoOfSlug(repos: readonly Repo[], slug: string) {
  return (
    repos.find((repo) => {
      const remote = repo.gitRemoteIdentity?.canonicalKey.toLowerCase()
      const upstream = repo.upstream && `${repo.upstream.owner}/${repo.upstream.repo}`.toLowerCase()
      return remote?.endsWith(`/${slug}`) || upstream === slug
    }) ?? null
  )
}

function itemRepo(repos: readonly Repo[], item: BotItem) {
  for (const link of item.links) {
    const pr = link.kind === 'pr' || link.kind === 'dispatch' ? link.pr : null
    const repo = pr?.shown ? repoOfWorktree(repos, pr.worktreeId) : null
    if (repo) {
      return repo
    }
  }
  for (const link of item.links) {
    const reference =
      link.kind === 'pr' ? link.ref : link.kind === 'url' || link.kind === 'file' ? link.ref : null
    const slug = reference && repositorySlug(reference.replace(/^url:/, ''))
    const repo = slug ? repoOfSlug(repos, slug) : null
    if (repo) {
      return repo
    }
  }
  return null
}

function itemAgent(item: BotItem): BotAgent | null {
  const dispatches = item.links.filter((link) => link.kind === 'dispatch')
  const working = dispatches.find((link) => link.state === 'working' && link.agent)
  const agent = (working ?? dispatches.findLast((link) => link.agent))?.agent
  return agent && isBotAgent(agent) ? agent : null
}

/** Who and where a task belongs to, read only from its own records and the schedule. */
export function resolveNodeIdentity(
  item: TaskBoardItem,
  row: Pick<ScheduleRow, 'account' | 'workspace'> | undefined,
  repos: readonly Repo[]
): NodeIdentity {
  const { source } = item
  const scheduled = row?.account && isBotAgent(row.account) ? row.account : null
  const worked = repoOfWorktree(repos, row?.workspace)
  if (source.provider === 'github' || source.provider === 'gitlab') {
    return { repo: getWorkItemRepo(repos, source.item) ?? worked, bot: null, agent: scheduled }
  }
  if (source.provider === 'linear') {
    return { repo: worked, bot: null, agent: scheduled }
  }
  if (source.kind === 'worker') {
    const label = source.worker.agentLabel
    return {
      repo: worked ?? repoOfWorktree(repos, source.worker.worktreeId),
      bot: null,
      agent: scheduled ?? (label && isBotAgent(label) ? label : null)
    }
  }
  return {
    repo: worked ?? itemRepo(repos, source.item),
    bot: source.bot,
    agent: scheduled ?? itemAgent(source.item)
  }
}

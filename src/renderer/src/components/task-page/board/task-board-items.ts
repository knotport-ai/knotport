import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { GitLabWorkItem } from '../../../../../shared/gitlab/gitlab-types'
import type { LinearIssue } from '../../../../../shared/linear/issue-types'
import type { ProviderCheckSummary } from '../../../../../shared/github/pull-requests/pull-request-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { TaskProvider } from '../../../../../shared/work-items/task-providers'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { KnotportWorkerDispatchStatus } from '../../../../../shared/work-items/task-board-knotport'
import { getWorkspaceAttachments } from '../../../../../shared/workspace-attachments/workspace-attachments'
import { findGithubWorkItemWorkspaceAttachment } from '@/lib/work-items/github/github-work-item-workspace-attachment'
import {
  buildLinearIssueWorkspaceAttachmentIndex,
  findLinearIssueWorkspaceAttachmentInIndex
} from '@/lib/work-items/linear/linear-issue-workspace-attachment'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'

export type TaskBoardProvider = TaskProvider | 'knotport'

/** An orchestration worker running on this machine that no bot item shows. */
export type KnotportWorkerRow = {
  paneKey: string
  dispatchId: string
  title: string
  agentLabel: string | null
  dispatchStatus: KnotportWorkerDispatchStatus | null
  agentState: string | null
  worktreeId: string | null
  updatedAt: number
}

export type TaskBoardItemSource =
  | { provider: 'github'; item: GitHubWorkItem }
  | { provider: 'gitlab'; item: GitLabWorkItem }
  | { provider: 'linear'; item: LinearIssue }
  | { provider: 'knotport'; kind: 'item'; bot: Bot; item: BotItem }
  | { provider: 'knotport'; kind: 'worker'; worker: KnotportWorkerRow }

export type TaskBoardPerson = { login: string; name?: string | null; avatarUrl?: string }

export type TaskBoardItem = {
  key: string
  provider: TaskBoardProvider
  kind: 'issue' | 'pr'
  /** `desktop#4388`, `relay!208`, `KNO-807`. */
  ref: string
  title: string
  url: string
  labels: readonly string[]
  updatedAt: string
  state: 'open' | 'draft' | 'closed' | 'merged'
  providerStateName: string | null
  providerStateType: string | null
  assignee: TaskBoardPerson | null
  author: string | null
  reviewRequestedLogins: readonly string[]
  reviewDecision: 'approved' | 'changes_requested' | 'review_required' | null
  checksSummary?: ProviderCheckSummary
  source: TaskBoardItemSource
}

function repoLabel(repos: readonly Repo[], item: Pick<GitHubWorkItem, 'repoId' | 'repoHostId'>) {
  return getWorkItemRepo(repos, item)?.displayName ?? null
}

export function githubTaskBoardItem(item: GitHubWorkItem, repos: readonly Repo[]): TaskBoardItem {
  const repoName = repoLabel(repos, item)
  const assignee = item.assignees?.[0]
  return {
    key: `github:${item.repoId}:${item.repoHostId ?? ''}:${item.type}:${item.number}`,
    provider: 'github',
    kind: item.type,
    ref: `${repoName ?? ''}#${item.number}`,
    title: item.title,
    url: item.url,
    labels: item.labels,
    updatedAt: item.updatedAt,
    state: item.state,
    providerStateName: null,
    providerStateType: null,
    assignee: assignee
      ? { login: assignee.login, name: assignee.name, avatarUrl: assignee.avatarUrl }
      : null,
    author: item.author,
    reviewRequestedLogins: (item.reviewRequests ?? []).map((user) => user.login),
    reviewDecision:
      item.reviewDecision === 'APPROVED'
        ? 'approved'
        : item.reviewDecision === 'CHANGES_REQUESTED'
          ? 'changes_requested'
          : item.reviewDecision === 'REVIEW_REQUIRED'
            ? 'review_required'
            : null,
    checksSummary: item.checksSummary,
    source: { provider: 'github', item }
  }
}

export function gitlabTaskBoardItem(item: GitLabWorkItem, repos: readonly Repo[]): TaskBoardItem {
  const repoName = repoLabel(repos, item)
  const kind = item.type === 'mr' ? 'pr' : 'issue'
  return {
    key: `gitlab:${item.repoId}:${item.repoHostId ?? ''}:${item.type}:${item.number}`,
    provider: 'gitlab',
    kind,
    ref: `${repoName ?? ''}${item.type === 'mr' ? '!' : '#'}${item.number}`,
    title: item.title,
    url: item.url,
    labels: item.labels,
    updatedAt: item.updatedAt,
    state:
      item.state === 'merged'
        ? 'merged'
        : item.state === 'closed' || item.state === 'locked'
          ? 'closed'
          : item.state === 'draft'
            ? 'draft'
            : 'open',
    providerStateName: null,
    providerStateType: null,
    assignee: null,
    author: item.author,
    reviewRequestedLogins: [],
    reviewDecision: item.reviewDecision ?? null,
    checksSummary: item.checksSummary,
    source: { provider: 'gitlab', item }
  }
}

export function linearTaskBoardItem(issue: LinearIssue): TaskBoardItem {
  return {
    key: `linear:${issue.workspaceId ?? ''}:${issue.id}`,
    provider: 'linear',
    kind: 'issue',
    ref: issue.identifier,
    title: issue.title,
    url: issue.url,
    labels: issue.labels,
    updatedAt: issue.updatedAt,
    state: issue.state.type === 'completed' || issue.state.type === 'canceled' ? 'closed' : 'open',
    providerStateName: issue.state.name,
    providerStateType: issue.state.type,
    assignee: issue.assignee
      ? {
          login: issue.assignee.displayName,
          name: issue.assignee.displayName,
          avatarUrl: issue.assignee.avatarUrl
        }
      : null,
    author: null,
    reviewRequestedLogins: [],
    reviewDecision: null,
    source: { provider: 'linear', item: issue }
  }
}

export function knotportItemBoardItem(bot: Bot, item: BotItem): TaskBoardItem {
  return {
    key: `knotport:item:${bot.hostId}:${bot.id}:${item.uid}`,
    provider: 'knotport',
    kind: 'issue',
    ref: `#${item.number}`,
    title: item.title,
    url: '',
    labels: [],
    updatedAt: new Date(item.lastActivityAt || item.updatedAt).toISOString(),
    state: item.status === 'done' || item.status === 'canceled' ? 'closed' : 'open',
    providerStateName: null,
    providerStateType: item.status,
    assignee: null,
    author: null,
    reviewRequestedLogins: [],
    reviewDecision: null,
    source: { provider: 'knotport', kind: 'item', bot, item }
  }
}

export function knotportWorkerBoardItem(worker: KnotportWorkerRow): TaskBoardItem {
  const finished =
    worker.dispatchStatus === 'completed' ||
    worker.dispatchStatus === 'failed' ||
    worker.dispatchStatus === 'circuit_broken'
  return {
    key: `knotport:worker:${worker.paneKey}`,
    provider: 'knotport',
    kind: 'issue',
    ref: '',
    title: worker.title,
    url: '',
    labels: [],
    updatedAt: new Date(worker.updatedAt).toISOString(),
    state: finished ? 'closed' : 'open',
    providerStateName: null,
    providerStateType: worker.dispatchStatus,
    assignee: null,
    author: null,
    reviewRequestedLogins: [],
    reviewDecision: null,
    source: { provider: 'knotport', kind: 'worker', worker }
  }
}

export type TaskBoardAttachmentIndex = {
  find: (item: TaskBoardItem) => Worktree | null
}

/** One pass over workspaces per render; cards then look up their linked workspace by provider/type/number. */
export function buildTaskBoardAttachmentIndex(
  worktrees: readonly Worktree[]
): TaskBoardAttachmentIndex {
  const byNumber = new Map<string, Worktree[]>()
  for (const worktree of worktrees) {
    if (worktree.isArchived) {
      continue
    }
    for (const attachment of getWorkspaceAttachments(worktree)) {
      if (attachment.provider !== 'github' && attachment.provider !== 'gitlab') {
        continue
      }
      const key = `${attachment.provider}:${attachment.type}:${attachment.number}`
      const list = byNumber.get(key)
      if (list) {
        list.push(worktree)
      } else {
        byNumber.set(key, [worktree])
      }
    }
  }
  const linearIndex = buildLinearIssueWorkspaceAttachmentIndex(worktrees)
  return {
    find(item) {
      const { source } = item
      if (source.provider === 'knotport') {
        return null
      }
      if (source.provider === 'linear') {
        return findLinearIssueWorkspaceAttachmentInIndex(linearIndex, source.item)
      }
      if (source.provider === 'github') {
        const candidates = byNumber.get(`github:${source.item.type}:${source.item.number}`)
        return candidates
          ? findGithubWorkItemWorkspaceAttachment(
              candidates,
              source.item.repoId,
              source.item.type,
              source.item.number,
              source.item.url
            )
          : null
      }
      const candidates = byNumber.get(`gitlab:${source.item.type}:${source.item.number}`)
      return (
        candidates?.find((worktree) =>
          getWorkspaceAttachments(worktree).some(
            (attachment) =>
              attachment.provider === 'gitlab' &&
              attachment.type === source.item.type &&
              attachment.number === source.item.number &&
              (attachment.url
                ? attachment.url === source.item.url
                : worktree.repoId === source.item.repoId)
          )
        ) ?? null
      )
    }
  }
}

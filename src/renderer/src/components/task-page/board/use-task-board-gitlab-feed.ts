import { useEffect, useState } from 'react'
import type { GitLabWorkItem } from '../../../../../shared/gitlab/gitlab-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { mapSettledWithConcurrency } from '../../../../../shared/concurrency/map-with-concurrency'
import { gitLabApiFor } from '@/runtime/repository-gitlab/gitlab-owner-api'
import { getTaskPageRepoSourceContext } from '../../../lib/work-items/task-repo-source-context'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import {
  TASK_BOARD_LOAD_SETTLED,
  type TaskBoardReadState
} from '../../../../../shared/work-items/task-board-load'
import {
  dedupeTaskBoardRows,
  type TaskBoardFeedInput,
  type TaskBoardProviderFeed
} from './task-board-feed-input'

const EMPTY_GITLAB: GitLabWorkItem[] = []
const EMPTY_KEYS: string[] = []
// Index of the opened-MRs read in `reads`; with Assigned to me it lists MRs that request the viewer's review.
const REVIEWING_READ_INDEX = 1
const GITLAB_CONCURRENCY = 4
const GITLAB_LIMIT = 50

function isGitLabRemote(repo: Repo): boolean {
  return /gitlab/i.test(repo.gitRemoteIdentity?.canonicalKey ?? '')
}

type GitLabListResult = { items: GitLabWorkItem[]; error?: { type?: string; message: string } }

// Why session-scoped: GitLab reads have no store cache, and the board should paint its last rows on reopen.
const gitlabSessionCache = new Map<string, GitLabWorkItem[]>()

export function useTaskBoardGitLabFeed(
  input: TaskBoardFeedInput,
  selected: boolean,
  active: boolean,
  nonce: number
): TaskBoardProviderFeed<GitLabWorkItem> {
  const enabled = selected && active
  const { selectedRepos, selectedReposKey, tab } = input
  const requestKey = JSON.stringify([selectedReposKey, tab])
  const [state, setState] = useState(() => ({
    key: requestKey,
    items: gitlabSessionCache.get(requestKey) ?? EMPTY_GITLAB,
    reviewKeys: EMPTY_KEYS,
    loaded: false,
    error: null as string | null
  }))
  useEffect(() => {
    if (!enabled) {
      return
    }
    const repos = selectedRepos.filter(isGitLabRemote)
    if (state.key !== requestKey) {
      setState({
        key: requestKey,
        items: gitlabSessionCache.get(requestKey) ?? EMPTY_GITLAB,
        reviewKeys: EMPTY_KEYS,
        loaded: false,
        error: null
      })
    }
    if (repos.length === 0) {
      setState({
        key: requestKey,
        items: EMPTY_GITLAB,
        reviewKeys: EMPTY_KEYS,
        loaded: true,
        error: null
      })
      return
    }
    let cancelled = false
    const mine = tab === 'mine'
    const reads = (repo: Repo): Promise<GitLabListResult>[] => {
      const selector = {
        repoPath: repo.path,
        repoId: repo.id,
        sourceContext: getTaskPageRepoSourceContext(repo, 'gitlab'),
        repoOwnerExecutionHostId: getRepoExecutionHostId(repo)
      }
      const api = gitLabApiFor(selector)
      const issues = (state: 'opened' | 'closed') =>
        api.listIssues({
          ...selector,
          state,
          assignee: mine ? '@me' : undefined,
          limit: GITLAB_LIMIT
        }) as Promise<GitLabListResult>
      const mrs = (state: 'opened' | 'merged', involvement?: 'reviewing' | 'authored') =>
        api.listMRs({
          ...selector,
          state,
          ...(involvement ? { involvement } : {}),
          page: 1,
          perPage: GITLAB_LIMIT
        }) as Promise<GitLabListResult>
      return [
        issues('opened'),
        mrs('opened', mine ? 'reviewing' : undefined),
        issues('closed'),
        mrs('merged', mine ? 'authored' : undefined)
      ]
    }
    void mapSettledWithConcurrency(repos, GITLAB_CONCURRENCY, async (repo) => ({
      repo,
      results: await Promise.allSettled(reads(repo))
    })).then((settled) => {
      if (cancelled) {
        return
      }
      const items: GitLabWorkItem[] = []
      const reviewKeys: string[] = []
      const errors: string[] = []
      for (const entry of settled) {
        if (entry.status !== 'fulfilled') {
          errors.push(readIpcErrorDetail(entry.reason) ?? 'gitlab')
          continue
        }
        const repoHostId = getRepoExecutionHostId(entry.value.repo)
        for (const [index, result] of entry.value.results.entries()) {
          if (result.status !== 'fulfilled') {
            errors.push(readIpcErrorDetail(result.reason) ?? 'gitlab')
            continue
          }
          if (result.value.error && result.value.error.type !== 'not_found') {
            errors.push(result.value.error.message)
          }
          for (const item of result.value.items ?? []) {
            items.push({ ...item, repoId: entry.value.repo.id, repoHostId })
            if (mine && index === REVIEWING_READ_INDEX) {
              reviewKeys.push(
                `gitlab:${entry.value.repo.id}:${repoHostId}:${item.type}:${item.number}`
              )
            }
          }
        }
      }
      const merged = dedupeTaskBoardRows(
        items,
        (item) => `${item.repoId}:${item.type}:${item.number}`
      )
      gitlabSessionCache.set(requestKey, merged)
      setState({
        key: requestKey,
        items: merged,
        reviewKeys,
        loaded: true,
        error: merged.length === 0 && errors.length > 0 ? errors[0] : null
      })
    })
    return () => {
      cancelled = true
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Why: requestKey and nonce define a read; repo arrays are rebuilt each render.
  }, [enabled, requestKey, nonce])
  const current = state.key === requestKey ? state : null
  // GitLab reads every state at once, so open work and Done settle together.
  const read: TaskBoardReadState = current?.loaded
    ? current.error
      ? 'failed'
      : 'answered'
    : gitlabSessionCache.has(requestKey)
      ? 'cached'
      : 'waiting'
  return {
    items: selected
      ? (current?.items ?? gitlabSessionCache.get(requestKey) ?? EMPTY_GITLAB)
      : EMPTY_GITLAB,
    reviewRequestedKeys: selected ? (current?.reviewKeys ?? EMPTY_KEYS) : EMPTY_KEYS,
    load: enabled ? { open: read, done: read } : TASK_BOARD_LOAD_SETTLED,
    error: enabled ? (current?.error ?? null) : null
  }
}

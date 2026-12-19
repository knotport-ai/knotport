import { useEffect, useRef } from 'react'
import type { ProviderCheckSummary } from '../../../../../shared/github/pull-requests/pull-request-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { useAppStore } from '@/store/index'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'
import { getTaskPageRepoSourceContext } from '../../../lib/work-items/task-repo-source-context'
import { deriveTaskPagePRCheckSummary } from '../task-page-pr-check-summary'
import type { TaskBoardColumns } from './use-task-board-columns'

// Mirrors the list's eager prefetch bound; the store caches each read by head SHA with a TTL.
const EAGER_LIMIT = 30

/** GitHub PR cards that arrive without a checks summary read it once, so the pill can show. */
export function useTaskBoardPrChecks(
  columns: TaskBoardColumns,
  repos: readonly Repo[],
  patch: (key: string, summary: ProviderCheckSummary) => void,
  active = true
): void {
  const fetchPRChecks = useAppStore((s) => s.fetchPRChecks)
  const requested = useRef(new Set<string>())
  useEffect(() => {
    if (!active) {
      return
    }
    const cards = [...columns['needs-you'], ...columns['in-review'], ...columns['in-progress']]
    let started = 0
    for (const card of cards) {
      const { source, key } = card.item
      if (started >= EAGER_LIMIT) {
        return
      }
      if (
        source.provider !== 'github' ||
        source.item.type !== 'pr' ||
        card.item.checksSummary ||
        requested.current.has(key)
      ) {
        continue
      }
      const repo = getWorkItemRepo(repos, source.item)
      if (!repo) {
        continue
      }
      requested.current.add(key)
      started += 1
      const item = source.item
      void fetchPRChecks(
        repo.path,
        item.number,
        item.branchName,
        item.headSha,
        item.prRepo ?? null,
        {
          repoId: repo.id,
          sourceContext: getTaskPageRepoSourceContext(repo, 'github')
        }
      )
        .then((checks) => {
          if (checks.length > 0) {
            patch(key, deriveTaskPagePRCheckSummary(checks))
          }
        })
        .catch(() => {})
    }
  }, [active, columns, repos, fetchPRChecks, patch])
}

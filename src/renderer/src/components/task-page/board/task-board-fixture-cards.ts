// Synthetic cards for the board's component fixture; nothing here reaches the app's own data.
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type {
  TaskBoardAgentState,
  TaskBoardColumnId
} from '../../../../../shared/work-items/task-board-status'
import { githubTaskBoardItem } from './task-board-items'
import type { TaskBoardCard, TaskBoardColumns } from './use-task-board-columns'

// Synthetic data only.
export const NOW = Date.parse('2026-12-11T12:00:00Z')
export const MIN = 60_000
const REPOS: Repo[] = [
  {
    id: 'repo-desktop',
    path: '/repo/desktop',
    displayName: 'desktop',
    badgeColor: '#6f9dd2',
    addedAt: 0
  },
  { id: 'repo-relay', path: '/repo/relay', displayName: 'relay', badgeColor: '#5cab86', addedAt: 0 }
]
// Inline initials so no login resolves to a real github.com avatar.
const avatar = (initials: string, fill: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="${fill}"/><text x="20" y="26" font-family="Helvetica" font-size="15" font-weight="600" fill="white" text-anchor="middle">${initials}</text></svg>`
  )}`
const person = (login: string, name: string, initials: string, fill: string) => ({
  login,
  name,
  avatarUrl: avatar(initials, fill)
})

function item(
  repoId: string,
  type: GitHubWorkItem['type'],
  number: number,
  title: string,
  state: GitHubWorkItem['state'],
  extra: Partial<GitHubWorkItem> = {}
): GitHubWorkItem {
  return {
    id: `${repoId}-${number}`,
    type,
    number,
    title,
    state,
    url: `https://example.com/${repoId}/${number}`,
    labels: [],
    updatedAt: new Date(NOW - 30 * MIN).toISOString(),
    author: 'tvaldez',
    repoId,
    ...extra
  }
}

function card(
  column: TaskBoardColumnId,
  workItem: GitHubWorkItem,
  agent: TaskBoardAgentState | null = null,
  viewerReviewRequested = false
): TaskBoardCard {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: cards read only a workspace's presence and id.
  const workspace = agent ? ({ id: `ws-${workItem.number}` } as Worktree) : null
  return {
    item: githubTaskBoardItem(workItem, REPOS),
    column,
    workspace,
    agent,
    viewerReviewRequested,
    linkedPr: null
  }
}

export const checks = (
  state: 'success' | 'failure' | 'pending',
  passed: number,
  total: number
) => ({
  state,
  total,
  passed,
  failed: state === 'failure' ? total - passed : 0,
  pending: state === 'pending' ? total - passed : 0,
  neutral: 0
})

export const COLUMNS: TaskBoardColumns = {
  todo: [
    card(
      'todo',
      item(
        'repo-desktop',
        'issue',
        4388,
        'Windows: quick open fails on paths with spaces',
        'open',
        { labels: ['bug'] }
      )
    ),
    card(
      'todo',
      item(
        'repo-desktop',
        'issue',
        4376,
        'Settings search misses the Automations section',
        'open',
        { assignees: [person('ychen', 'Y. Chen', 'YC', '#3a8592')] }
      )
    ),
    card(
      'todo',
      item('repo-relay', 'issue', 212, 'Ports panel: copy the forwarded URL', 'open', {
        labels: ['feature']
      })
    )
  ],
  'in-progress': [
    card(
      'in-progress',
      item('repo-desktop', 'issue', 4360, 'Terminal scrollback lost after SSH reconnect', 'open', {
        labels: ['bug', 'ssh']
      }),
      'working'
    ),
    card(
      'in-progress',
      item('repo-desktop', 'issue', 4344, 'Rate-limit check hydration on large repos', 'open', {
        labels: ['performance']
      }),
      'working'
    ),
    card(
      'in-progress',
      item('repo-desktop', 'pr', 4349, 'Throttle check hydration per repository', 'draft', {
        checksSummary: checks('pending', 4, 7)
      })
    ),
    card(
      'in-progress',
      item('repo-desktop', 'issue', 4302, 'Add keyboard reorder for pinned workspaces', 'open', {
        assignees: [person('mrossi', 'M. Rossi', 'MR', '#b86b3a')]
      }),
      'idle'
    )
  ],
  'needs-you': [
    card(
      'needs-you',
      item(
        'repo-desktop',
        'issue',
        4329,
        'Workspace cleanup skips folders with untracked files',
        'open',
        { labels: ['bug', 'cleanup'] }
      ),
      'waiting'
    ),
    card(
      'needs-you',
      item('repo-desktop', 'pr', 4341, 'Migrate task list rows to virtual scroll', 'open', {
        checksSummary: checks('success', 12, 12)
      }),
      null,
      true
    )
  ],
  'in-review': [
    card(
      'in-review',
      item('repo-desktop', 'pr', 4335, 'Fix theme flicker when switching appearance', 'open', {
        reviewDecision: 'CHANGES_REQUESTED',
        checksSummary: checks('failure', 8, 9)
      })
    ),
    card(
      'in-review',
      item('repo-relay', 'pr', 208, 'Retry pairing after a network change', 'open', {
        checksSummary: checks('pending', 3, 5)
      })
    ),
    card(
      'in-review',
      item('repo-desktop', 'pr', 4318, 'Resume picker shows a stale branch name', 'open', {
        reviewDecision: 'APPROVED',
        checksSummary: checks('success', 9, 9)
      })
    )
  ],
  done: [card('done', item('repo-desktop', 'pr', 4320, 'Virtualize the task list', 'merged'))]
}

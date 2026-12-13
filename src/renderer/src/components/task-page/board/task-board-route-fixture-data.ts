// Synthetic Tasks route data for TaskBoardRoute.fixture.tsx: invented repos, people and links, and GitHub
// reads that answer on a fixed schedule so each loading frame is reproducible.
import { useAppStore } from '@/store'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { updateTaskBoardPreferences } from './task-board-preferences'
import { fixturePrDetails } from '@/components/github-item-dialog/open-dialog/github-item-dialog-fixture-pr'

const HOUR = 3_600_000

export const ROUTE_REPOS: Repo[] = [
  {
    id: 'route-desktop',
    path: '/fixture/sample-org/desktop',
    displayName: 'desktop',
    badgeColor: '#64748b',
    addedAt: 1,
    upstream: { owner: 'sample-org', repo: 'desktop' }
  },
  {
    id: 'route-relay',
    path: '/fixture/sample-org/relay',
    displayName: 'relay',
    badgeColor: '#0ea5e9',
    addedAt: 2,
    upstream: { owner: 'sample-org', repo: 'relay' }
  }
]

type Seed = [repo: 0 | 1, type: 'issue' | 'pr', number: number, title: string, hoursAgo: number]

const OPEN: Seed[] = [
  [0, 'issue', 4412, 'Pinned terminal layouts reset after a paired machine reconnects', 2],
  [0, 'issue', 4407, 'Search field loses its query when the sidebar collapses', 5],
  [1, 'issue', 208, 'Relay drops the first frame after a host wakes', 7],
  [0, 'pr', 4420, 'Keep pinned layouts when paired machines reconnect', 1],
  [1, 'pr', 211, 'Retry relay handshakes with jitter', 3],
  [0, 'issue', 4399, 'Export settings writes an empty file on a fresh profile', 26],
  [1, 'issue', 204, 'Show the relay region in the connection popover', 30]
]
const DONE: Seed[] = [
  [0, 'pr', 4391, 'Debounce workspace reorder writes', 40],
  [1, 'issue', 199, 'Relay status flickers while reconnecting', 60]
]

function item([repo, type, number, title, hoursAgo]: Seed, closed: boolean): GitHubWorkItem {
  const { id, upstream } = ROUTE_REPOS[repo]
  const slug = `${upstream?.owner}/${upstream?.repo}`
  return {
    id: `route-${id}-${type}-${number}`,
    type,
    number,
    title,
    state: closed ? (type === 'pr' ? 'merged' : 'closed') : 'open',
    url: `https://github.com/${slug}/${type === 'pr' ? 'pull' : 'issues'}/${number}`,
    labels: [],
    updatedAt: new Date(Date.now() - hoursAgo * HOUR).toISOString(),
    author: 'sample-author',
    // Why: an empty avatar URL falls back to github.com/<login>.png, which can fetch a real account's picture.
    authorAvatarUrl: 'data:,',
    repoId: id,
    repoHostId: 'local'
  }
}

const OPEN_ITEMS = OPEN.map((seed) => item(seed, false))
const DONE_ITEMS = DONE.map((seed) => item(seed, true))

function rowsFor(query: string, repoIds: ReadonlySet<string>): GitHubWorkItem[] {
  const rows = query.includes('closed:>=') ? DONE_ITEMS : OPEN_ITEMS
  return rows.filter((row) => repoIds.has(row.repoId ?? ''))
}

export type RouteSchedule = {
  /** When the repo list lands; 0 means it is there on the first frame. */
  reposAtMs: number
  /** When open-work reads answer; null never answers. */
  openAtMs: number | null
  doneAtMs: number | null
  /** The store already holds the last answers for this scope. */
  cached: boolean
  /** Opens on the Knotport source and switches to All at this time. */
  switchToAllAtMs?: number
  /** Opens in List view and switches to Board at this time. */
  boardAtMs?: number
  /** Every other GitHub read is held; an item's details answer with a long synthetic conversation. */
  answerPrDetails?: boolean
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Installs synthetic repos and GitHub reads on the schedule, timed from this call. */
export function installRouteSchedule(schedule: RouteSchedule): void {
  const startedAt = performance.now()
  const at = (ms: number | null) =>
    ms === null
      ? new Promise<never>(() => {})
      : wait(Math.max(0, ms - (performance.now() - startedAt)))
  updateTaskBoardPreferences({
    view: schedule.boardAtMs ? 'list' : 'board',
    source: schedule.switchToAllAtMs ? 'knotport' : 'all',
    tab: 'all',
    collapsed: [],
    hidden: []
  })
  useAppStore.setState({
    persistedUIReady: true,
    activeView: 'tasks',
    repos: schedule.reposAtMs === 0 ? ROUTE_REPOS : [],
    getCachedWorkItems: (repoId, _limit, query) =>
      schedule.cached ? rowsFor(query, new Set([repoId])) : null,
    fetchWorkItemsAcrossRepos: async (repos, _perRepo, _display, query) => {
      await at(query.includes('closed:>=') ? schedule.doneAtMs : schedule.openAtMs)
      const repoIds = new Set(repos.map((repo) => repo.repoId))
      return { items: rowsFor(query, repoIds), failedCount: 0, githubUnavailable: false }
    },
    fetchWorkItemsNextPage: async () => ({ items: [], failedCount: 0, errorTypes: [] }),
    fetchPRChecks: async () => []
  })
  // Why: the fixture page has no runtime; the board's Knotport source reads an empty bot list.
  const { runtime } = window.api
  const call = runtime.call.bind(runtime)
  Reflect.set(runtime, 'call', (request: Parameters<typeof call>[0]) =>
    request.method === 'bots.list'
      ? Promise.resolve({ ok: true, result: { bots: [] } })
      : call(request)
  )
  if (schedule.answerPrDetails) {
    const held = Object.fromEntries(
      Object.entries(window.api.gh).map(([name, value]) => [
        name,
        typeof value === 'function' && !/^on[A-Z]/.test(name) ? () => new Promise(() => {}) : value
      ])
    )
    const workItemDetails: typeof window.api.gh.workItemDetails = async ({ number, type }) => {
      const row = [...OPEN_ITEMS, ...DONE_ITEMS].find(
        (item) => item.type === type && item.number === number
      )
      return row ? fixturePrDetails(row) : new Promise<never>(() => {})
    }
    held.workItemDetails = workItemDetails
    Reflect.set(window.api, 'gh', held)
  }
  if (schedule.boardAtMs) {
    setTimeout(() => updateTaskBoardPreferences({ view: 'board' }), schedule.boardAtMs)
  }
  if (schedule.switchToAllAtMs) {
    setTimeout(() => updateTaskBoardPreferences({ source: 'all' }), schedule.switchToAllAtMs)
  }
  if (schedule.reposAtMs > 0) {
    setTimeout(() => useAppStore.setState({ repos: ROUTE_REPOS }), schedule.reposAtMs)
  }
}

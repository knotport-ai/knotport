import { defineFixture } from '../../../component-fixtures/component-fixture'
import { TaskPageHost } from '@/app-shell/TaskPageHost'
import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { installRouteSchedule, type RouteSchedule } from './task-board-route-fixture-data'

// The real Tasks route (lazy page chunk, Suspense fallback, page model and board) with synthetic reads on
// a fixed schedule; config/scripts/component-fixtures timelines capture its frames.
function routeFixture(schedule: RouteSchedule, interact?: (frame: HTMLElement) => Promise<void>) {
  return defineFixture({
    width: 1240,
    setup: () => installRouteSchedule(schedule),
    interact,
    // Why the provider: the app shell supplies it above every page; PR actions ask it to confirm.
    render: () => (
      <ConfirmationDialogProvider>
        <div className="flex h-[640px] flex-col bg-background text-foreground">
          <TaskPageHost isActive />
        </div>
      </ConfirmationDialogProvider>
    )
  })
}

/** Launch into Tasks: the repo list lands after the page, then open work, then Done. */
export const coldLaunch = routeFixture({
  reposAtMs: 500,
  openAtMs: 1400,
  doneAtMs: 2600,
  cached: false
})
/** Return to a board whose answers the store kept; the refresh answers later. */
export const cachedBoard = routeFixture({
  reposAtMs: 0,
  openAtMs: 2000,
  doneAtMs: 2000,
  cached: true
})
/** Open work answers quickly; the Done read never does. */
export const slowDone = routeFixture({
  reposAtMs: 0,
  openAtMs: 600,
  doneAtMs: null,
  cached: false
})
/** The page mounts before the repo list lands (a launch restored into Tasks on a slow disk). */
export const reposAfterPage = routeFixture({
  reposAtMs: 3600,
  openAtMs: 4400,
  doneAtMs: 5200,
  cached: false
})
/** Knotport first, then All: GitHub's cached rows must paint at once, with no skeleton flash. */
export const sourceSwitch = routeFixture({
  reposAtMs: 0,
  openAtMs: 6000,
  doneAtMs: 6000,
  cached: true,
  switchToAllAtMs: 3000
})
/** List first, then Board while the board's own reads are still out. */
export const listToBoard = routeFixture({
  reposAtMs: 0,
  openAtMs: 3800,
  doneAtMs: 4600,
  cached: false,
  boardAtMs: 3000
})

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
async function waitFor<T>(find: () => T | null | undefined): Promise<T | null> {
  for (let tries = 0; tries < 300; tries += 1) {
    const found = find()
    if (found) {
      return found
    }
    await nextFrame()
  }
  return null
}

/**
 * Clicks a board card by its reference, waits for its details, then optionally picks a tab and scrolls the
 * details halfway (0.5) or to the end (1).
 */
function openBoardCard(ref: string, options: { scrollTo?: number; tab?: string } = {}) {
  return async (frame: HTMLElement): Promise<void> => {
    const card = await waitFor(() =>
      [...frame.querySelectorAll<HTMLElement>('[data-task-board-card]')].find((node) =>
        node.textContent?.includes(ref)
      )
    )
    card?.click()
    const scroller = await waitFor(() =>
      [
        ...frame.querySelectorAll<HTMLElement>(
          '[data-testid="github-item-detail"] .overflow-y-auto'
        )
      ].find((node) => node.scrollHeight > node.clientHeight + 200)
    )
    if (options.tab) {
      const tab = [...frame.querySelectorAll<HTMLElement>('[role="tab"]')].find((node) =>
        node.textContent?.includes(options.tab ?? '')
      )
      tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      await nextFrame()
    }
    if (scroller && options.scrollTo !== undefined) {
      scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * options.scrollTo
    }
    await nextFrame()
  }
}
const PR_SCHEDULE: RouteSchedule = {
  reposAtMs: 0,
  openAtMs: 0,
  doneAtMs: 0,
  cached: true,
  answerPrDetails: true
}
/** All work with a PR selected: the real board, its 480 px detail panel and the PR's Conversation. */
export const prDetail = routeFixture(PR_SCHEDULE, openBoardCard('#4420'))
export const prDetailScrolled = routeFixture(PR_SCHEDULE, openBoardCard('#4420', { scrollTo: 0.6 }))
/** A merged PR from Done, its Checks tab, and an open issue, each in the same panel. */
export const mergedPrDetail = routeFixture(PR_SCHEDULE, openBoardCard('#4391'))
export const mergedPrChecks = routeFixture(PR_SCHEDULE, openBoardCard('#4391', { tab: 'Checks' }))
export const issueDetail = routeFixture(PR_SCHEDULE, openBoardCard('#4412'))
export const issueDetailScrolled = routeFixture(
  PR_SCHEDULE,
  openBoardCard('#4412', { scrollTo: 1 })
)

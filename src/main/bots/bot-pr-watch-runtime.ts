// The host's pull request watch reads: the poller on the automation scheduler's minute tick, at its own
// five-minute pace, reading each pull request through `gh pr view`. Never opens a closed items store.
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  BOT_PR_WATCH_POLL_MS,
  pollBotPrWatches,
  type BotPrWatchFetch,
  type BotPrWatchState
} from './bot-pr-watch-poller'

const lastPolls = new WeakMap<object, number>()
const polledAt = new WeakMap<object, Map<string, number>>()
const running = new WeakSet<object>()

const READ_TIMEOUT_MS = 20_000

const FAILED = new Set([
  'FAILURE',
  'ERROR',
  'CANCELLED',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE'
])
const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])

const text = (value: unknown): string => (typeof value === 'string' ? value.toUpperCase() : '')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A pull request as `gh pr view --json state,headRefOid,statusCheckRollup` prints it. */
export function botPrWatchStateOf(data: unknown): BotPrWatchState | null {
  if (!isRecord(data)) {
    return null
  }
  const record = data
  const state = text(record.state)
  if (state !== 'OPEN' && state !== 'MERGED' && state !== 'CLOSED') {
    return null
  }
  const rollup = Array.isArray(record.statusCheckRollup) ? record.statusCheckRollup : []
  const outcomes = rollup.map((entry: unknown) => {
    const check = isRecord(entry) ? entry : {}
    // A check run has a status and, once completed, a conclusion; a commit status has a state.
    const verdict = text(check.conclusion) || text(check.state)
    if (FAILED.has(verdict)) {
      return 'failing'
    }
    const done = !('status' in check) || text(check.status) === 'COMPLETED'
    return done && PASSED.has(verdict) ? 'passing' : 'pending'
  })
  const checks = outcomes.includes('failing')
    ? 'failing'
    : outcomes.includes('pending')
      ? 'pending'
      : outcomes.length > 0
        ? 'passing'
        : null
  const head = typeof record.headRefOid === 'string' ? record.headRefOid : null
  return {
    state: state === 'OPEN' ? 'open' : state === 'MERGED' ? 'merged' : 'closed',
    checks,
    headSha: head
  }
}

/** Reads `owner/repo#n` through the host's `gh`. */
export const ghBotPrWatchState: BotPrWatchFetch = async (prSubject) => {
  const match = /^([\w.-]+)\/([\w.-]+)#([1-9]\d*)$/.exec(prSubject)
  if (!match) {
    return null
  }
  const [, owner, repo, number] = match
  const { stdout } = await ghExecFileAsync(
    [
      'pr',
      'view',
      number!,
      '--repo',
      `${owner}/${repo}`,
      '--json',
      'state,headRefOid,statusCheckRollup'
    ],
    { timeout: READ_TIMEOUT_MS }
  )
  return botPrWatchStateOf(JSON.parse(stdout))
}

/** Reads the watched pull requests due a read, at most once per poll window; how many items it noted. */
export async function tickBotPrWatches(
  runtime: Pick<KnotportRuntimeService, 'botItems' | 'bots'>,
  now = Date.now(),
  fetch: BotPrWatchFetch = ghBotPrWatchState
): Promise<number> {
  const last = lastPolls.get(runtime)
  if (running.has(runtime) || (last !== undefined && now - last < BOT_PR_WATCH_POLL_MS)) {
    return 0
  }
  const store = runtime.bots.enabled() ? runtime.botItems.openedStore() : null
  if (!store) {
    return 0
  }
  running.add(runtime)
  lastPolls.set(runtime, now)
  try {
    const polled = polledAt.get(runtime) ?? new Map<string, number>()
    polledAt.set(runtime, polled)
    const bots = new Set(runtime.bots.list().map((bot) => bot.id))
    const noted = await pollBotPrWatches({ store, fetch, bots, now, polledAt: polled })
    if (noted.length > 0) {
      const records = await Promise.all(noted.map(({ itemUid }) => store.get(itemUid)))
      runtime.botItems.changed(records.flatMap((record) => (record ? [record] : [])))
      await runtime.botItems.sendOwedMail()
    }
    return noted.length
  } finally {
    running.delete(runtime)
  }
}

// What reads the items' pull request watches: on the host's minute tick, at most every five minutes, it
// reads a few watched pull requests (the longest unread first) and compares each with what its watch last
// saw. A merge or a close ends the watch; checks that failed on a new head count a cycle, and the cycle cap
// pauses the watch, which asks the owner on the item. A merge, a close or failed checks also write
// Knotport's line on the item, whose mail wakes its bot in the item's chat: a Needs you item keeps its
// watch, so the owner merging on GitHub wakes the bot to close it. Pull requests linked by hand and not
// watched yet are watched from here on. Reads are bounded per tick and never block the tick.
import { isOpenBotItemStatus } from '../../shared/bots/bot-items'
import type { BotItemsRemote } from './bot-items-ops'
import { PR_WATCH_MAX_CI_CONFLICT_CYCLES, type BotPrWatchRecord } from './bot-pr-watch-triggers'

export type BotPrWatchState = {
  state: 'open' | 'merged' | 'closed'
  /** The head's checks; null when it has none. */
  checks: 'passing' | 'failing' | 'pending' | null
  headSha: string | null
}

/** Reads a pull request (`owner/repo#n`) now; null when it can't be read. */
export type BotPrWatchFetch = (prSubject: string) => Promise<BotPrWatchState | null>

export type BotPrWatchEvent = 'pr_merged' | 'pr_closed' | 'ci_failed' | 'ci_passed'

export type BotPrWatchNoted = { itemUid: string; prSubject: string; event: BotPrWatchEvent }

export type BotPrWatchPollStore = Pick<
  BotItemsRemote,
  'prWatchSync' | 'prWatchArm' | 'prWatchUpdate' | 'prWatchMarkTerminal' | 'prWatchNote' | 'get'
>

export const BOT_PR_WATCH_POLL_MS = 5 * 60_000
/** Pull requests read per poll, so a long list is read a few at a time. */
export const BOT_PR_WATCH_READS_PER_POLL = 10

const keyOf = (pr: BotPrWatchState): string =>
  `poll:${pr.state}:${pr.checks ?? 'none'}:${pr.headSha ?? ''}`

function seen(key: string | null): { checks: string; headSha: string } | null {
  const [kind, , checks, headSha] = key?.split(':') ?? []
  return kind === 'poll' && checks !== undefined ? { checks, headSha: headSha ?? '' } : null
}

/** What changed since the watch last read the pull request; null when nothing it acts on. */
export function botPrWatchEvent(last: string | null, now: BotPrWatchState): BotPrWatchEvent | null {
  if (now.state === 'merged') {
    return 'pr_merged'
  }
  if (now.state === 'closed') {
    return 'pr_closed'
  }
  const before = seen(last)
  if (now.checks === 'failing') {
    return before?.checks === 'failing' && before.headSha === (now.headSha ?? '')
      ? null
      : 'ci_failed'
  }
  return now.checks === 'passing' && before?.checks !== 'passing' ? 'ci_passed' : null
}

/** Knotport's line on the item for a pull request that moved; null for one that needs no turn. */
export function botPrWatchNoteText(
  event: BotPrWatchEvent,
  prSubject: string,
  itemNumber: number
): string | null {
  switch (event) {
    case 'pr_merged':
      return `Pull request ${prSubject} was merged. If nothing else is left on item ${itemNumber}, close it now (\`bot item deliver ${itemNumber} --maturity merged --summary '<what landed>'\`); otherwise say on the item what remains.`
    case 'pr_closed':
      return `Pull request ${prSubject} was closed without merging. Find out why, then pick the work back up, link what replaces it, or ask your owner on item ${itemNumber} as Needs you.`
    case 'ci_failed':
      return `The checks on pull request ${prSubject} failed. Read the failing run and fix what is yours (ask your owner before pushing unless they already let you), or say on item ${itemNumber} why it is not.`
    case 'ci_passed':
      return null
  }
}

/** The watches to read now: one read per pull request, the longest unread first, at most `limit`. */
function due(
  watches: readonly BotPrWatchRecord[],
  bots: ReadonlySet<string>,
  polledAt: ReadonlyMap<string, number>,
  limit: number
): Map<string, BotPrWatchRecord[]> {
  const byPr = new Map<string, BotPrWatchRecord[]>()
  for (const watch of watches) {
    if (bots.has(watch.botId)) {
      byPr.set(watch.prSubject, [...(byPr.get(watch.prSubject) ?? []), watch])
    }
  }
  const order = [...byPr.keys()].toSorted(
    (a, b) => (polledAt.get(a) ?? 0) - (polledAt.get(b) ?? 0) || a.localeCompare(b)
  )
  return new Map(order.slice(0, limit).map((pr) => [pr, byPr.get(pr)!]))
}

async function noteOnItem(
  store: BotPrWatchPollStore,
  watch: BotPrWatchRecord,
  event: BotPrWatchEvent,
  now: number
): Promise<BotPrWatchNoted | null> {
  const item = await store.get(watch.itemUid)
  const text = item ? botPrWatchNoteText(event, watch.prSubject, item.number) : null
  if (!item || !text || !isOpenBotItemStatus(item.status)) {
    return null
  }
  const pr = watch.prSubject
  await store.prWatchNote(item.uid, text, { pr, event }, now)
  return { itemUid: item.uid, prSubject: pr, event }
}

/** Reads the watched pull requests due a read and acts on what moved; what it wrote on items. */
export async function pollBotPrWatches(deps: {
  store: BotPrWatchPollStore
  fetch: BotPrWatchFetch
  /** The bots whose watches are read: enabled and still here. */
  bots: ReadonlySet<string>
  now: number
  /** When each pull request was last read, kept by the caller between polls. */
  polledAt: Map<string, number>
  limit?: number
}): Promise<BotPrWatchNoted[]> {
  const { store, fetch, bots, now, polledAt } = deps
  const synced = await store.prWatchSync({ botId: null }, now)
  const active = [...(synced.activeWatches ?? [])]
  for (const candidate of synced.candidates) {
    if (bots.has(candidate.botId)) {
      const { watch } = await store.prWatchArm({ ...candidate, now })
      if (watch?.pausedReason === null) {
        active.push(watch)
      }
    }
  }
  const noted: BotPrWatchNoted[] = []
  for (const [pr, watches] of due(
    active,
    bots,
    polledAt,
    deps.limit ?? BOT_PR_WATCH_READS_PER_POLL
  )) {
    polledAt.set(pr, now)
    const read = await fetch(pr).catch(() => null)
    if (!read) {
      continue
    }
    const key = keyOf(read)
    const moved = watches.filter((watch) => watch.lastKey !== key)
    const events = moved.map((watch) => [watch, botPrWatchEvent(watch.lastKey, read)] as const)
    if (read.state !== 'open') {
      if (moved.length > 0) {
        await store.prWatchMarkTerminal(pr, read.state, key, now)
      }
    } else {
      for (const [watch, event] of events) {
        const cycles = watch.ciCycles + (event === 'ci_failed' ? 1 : 0)
        await store.prWatchUpdate(watch.botId, pr, {
          lastKey: key,
          headSha: read.headSha,
          lastEventAt: now,
          ciCycles: cycles,
          ...(cycles >= PR_WATCH_MAX_CI_CONFLICT_CYCLES && event === 'ci_failed'
            ? { pausedReason: 'ci_conflict_cap' as const }
            : {})
        })
      }
    }
    for (const [watch, event] of events) {
      const capped = event === 'ci_failed' && watch.ciCycles + 1 >= PR_WATCH_MAX_CI_CONFLICT_CYCLES
      // At the cap the owner is asked on the item instead, by the watch's pause.
      const note = event && !capped ? await noteOnItem(store, watch, event, now) : null
      if (note) {
        noted.push(note)
      }
    }
  }
  return noted
}

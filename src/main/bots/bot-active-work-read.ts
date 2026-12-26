// Reads a bot's live work for any of its turns: open items and the work record, cached for a few
// seconds per bot, since the work record checks each worker it lists.
import type { BotItem } from '../../shared/bots/bot-items'
import type { BotWorkerSummary } from '../../shared/bots/bot-work-list'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { type BotActiveWorkSection, botActiveWorkSection } from './bot-active-work'
import type { BotItemRecord } from './bot-items-schema'
import { type BotItemAccess, botItemListScope } from './bot-item-access'

const FRESH_MS = 15_000
/** Items in progress or waiting read, newest first; the block shows at most 12 rows anyway. */
const WORKING_READ = 12
/** Needs you items are read whole, a page at a time, so the oldest ask is never the one cut. */
const PAGE = 100

type Listed = Pick<BotItemRecord, 'number' | 'lastActivityAt'>
type Shown = Parameters<typeof botActiveWorkSection>[0][number]

export type BotActiveWorkReads<R extends Listed = BotItemRecord> = {
  items: (
    status: 'needs_you' | 'working' | 'waiting',
    limit: number,
    cursor?: { at: number; number: number }
  ) => Promise<{ items: R[]; counts: Partial<Record<BotItem['status'], number>> }>
  views: (items: readonly R[]) => Promise<Shown[]>
  reviews?: () => Promise<R[]>
  /** Items closed lately, shown only while a pull request of theirs is still open. */
  closed?: () => Promise<R[]>
  workers: () => Promise<BotWorkerSummary[]>
}

type Cached = { at: number; section: Promise<BotActiveWorkSection>; pending: boolean }

/** A reader of the section, which rejects on a failure so the turn keeps what it last had.
 *  Concurrent or slow reads for the same bot coalesce onto the single in-flight read so a
 *  turn-note timeout never stacks overlapping scans. */
export function createBotActiveWorkReader() {
  const cache = new Map<string, Cached>()
  return async <R extends Listed>(
    /** The bot and the scope its reads cover: one cache entry each. */
    key: string,
    reads: BotActiveWorkReads<R>,
    now?: number
  ): Promise<BotActiveWorkSection> => {
    const explicitNow = now !== undefined
    const startedAt = now ?? Date.now()
    const hit = cache.get(key)
    if (hit && (hit.pending || startedAt - hit.at < FRESH_MS)) {
      return hit.section
    }
    const section = (async () => {
      const needsYou: R[] = []
      let page = await reads.items('needs_you', PAGE)
      needsYou.push(...page.items)
      while (page.items.length === PAGE) {
        const last = page.items.at(-1)!
        page = await reads.items('needs_you', PAGE, {
          at: last.lastActivityAt,
          number: last.number
        })
        needsYou.push(...page.items)
      }
      const [working, waiting, workers, reviews, closed] = await Promise.all([
        reads.items('working', WORKING_READ),
        reads.items('waiting', WORKING_READ),
        reads.workers(),
        reads.reviews?.() ?? [],
        reads.closed?.() ?? []
      ])
      const active = new Map(working.items.map((item) => [item.number, item]))
      for (const item of reviews) {
        active.set(item.number, item)
      }
      const items = await reads.views([
        ...needsYou,
        ...active.values(),
        ...waiting.items,
        ...closed
      ])
      return botActiveWorkSection(items, workers, {
        // Items the reads left out still count toward "N more".
        unread:
          Math.max(0, (working.counts.working ?? 0) - active.size) +
          Math.max(0, (waiting.counts.waiting ?? 0) - waiting.items.length) +
          Math.max(0, (page.counts.needs_you ?? 0) - needsYou.length),
        now: startedAt,
        workingItemNumbers: new Set(active.keys())
      })
    })()
    const entry: Cached = { at: startedAt, section, pending: true }
    cache.set(key, entry)
    // Mark settled when done; a failed read is evicted so the next turn retries immediately.
    void section.then(
      () => {
        entry.pending = false
        if (!explicitNow) {
          entry.at = Date.now()
        }
      },
      () => {
        entry.pending = false
        if (cache.get(key)?.section === section) {
          cache.delete(key)
        }
      }
    )
    return section
  }
}

const readers = new WeakMap<
  KnotportRuntimeService,
  {
    revision: number
    read: ReturnType<typeof createBotActiveWorkReader>
  }
>()

/** What a turn's live work holds: whose items, and whether the bot's workers too. */
export type BotActiveWorkScope = { items: BotItemAccess; workers: boolean }

function scopeKey({ items, workers }: BotActiveWorkScope): string {
  return JSON.stringify([items.kind === 'everyone' ? '*' : items.accounts, workers])
}

/** The runtime's reads for a turn of one of `botId`'s chats. */
export function readBotActiveWork(
  runtime: KnotportRuntimeService,
  botId: string,
  scope: BotActiveWorkScope,
  freshness: 'cached' | 'fresh' = 'cached'
): Promise<BotActiveWorkSection> {
  // A change notice invalidates even a pending read that began before it.
  // Keep private refreshes out of the shared turn cache.
  const revision = runtime.botItems.workRevision
  const cached = freshness === 'cached' ? readers.get(runtime) : undefined
  const reader = cached && cached.revision === revision ? cached.read : createBotActiveWorkReader()
  if (freshness === 'cached') {
    readers.set(runtime, { revision, read: reader })
  }
  const people = botItemListScope(scope.items)
  return reader(`${botId}\n${scopeKey(scope)}`, {
    items: (status, limit, cursor) =>
      runtime.botItems
        .store()
        .list({ botId, statuses: [status], ...people, limit, ...(cursor ? { cursor } : {}) }),
    reviews: async () =>
      (
        await runtime.botItems.store().list({
          botId,
          statuses: ['working'],
          ...people,
          reviewsOnly: true,
          limit: -1
        })
      ).items,
    closed: async () =>
      (
        await runtime.botItems
          .store()
          .list({ botId, statuses: ['done'], ...people, limit: WORKING_READ })
      ).items,
    views: (items) => runtime.botItems.views(items),
    workers: async () => (scope.workers ? runtime.botWork.listActive(botId) : [])
  })
}

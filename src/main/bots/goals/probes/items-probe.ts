// The bot's own items, by their event sequence.
import { formatBotItemNumber } from '../../../../shared/bots/bot-item-reference'
import type { BotItemRecord } from '../../bot-items-schema'
import { PROBE_PAGE, type GoalProbeAdapter } from './probe-adapter'

export type ItemsReader = {
  latestEventId: (botId: string) => Promise<number>
  /** Most recently active first. */
  recent: (
    botId: string,
    limit: number
  ) => Promise<
    readonly Pick<
      BotItemRecord,
      'uid' | 'number' | 'title' | 'status' | 'lastEventId' | 'lastActivityAt'
    >[]
  >
  /** Which of these carry a proposal, or did: what a goal brought must not come back to it as news,
   *  however many it has brought since. */
  ofProposals: (uids: readonly string[]) => Promise<ReadonlySet<string>>
}

export function itemsProbe(items: ItemsReader): GoalProbeAdapter {
  return {
    minIntervalMs: 5 * 60 * 1000,
    head: async (_target, { botId }) => String(await items.latestEventId(botId)),
    poll: async (_target, watermark, { botId }) => {
      const since = Number(watermark)
      if (!Number.isSafeInteger(since)) {
        throw new Error('unreadable items watermark')
      }
      const recent = (await items.recent(botId, PROBE_PAGE)).filter(
        (item) => item.lastEventId > since
      )
      const own =
        recent.length > 0
          ? await items.ofProposals(recent.map(({ uid }) => uid))
          : new Set<string>()
      return {
        facts: recent
          .filter((item) => !own.has(item.uid))
          .map((item) => {
            const number = formatBotItemNumber(item.number)
            return {
              source: 'items' as const,
              key: `item:${item.uid}@${item.lastEventId}`,
              event: ITEM_EVENTS[item.status] ?? 'item_updated',
              summary: `${number} is ${item.status.replaceAll('_', ' ')}: ${item.title}`,
              occurredAt: item.lastActivityAt,
              anchor: `item:${item.uid}`,
              fields: { subject: number, state: item.status }
            }
          }),
        watermark: String(Math.max(since, ...recent.map((item) => item.lastEventId)))
      }
    }
  }
}

const ITEM_EVENTS: Partial<Record<BotItemRecord['status'], string>> = {
  needs_you: 'item_needs_you',
  waiting: 'item_waiting',
  done: 'item_done',
  canceled: 'item_canceled'
}

// What each bot has for its owner to look at, for its sidebar count and Activity tab: its new Up next
// suggestions and, for a Superagent, the proposals its briefings still ask about. Each change to either
// sends botsChanged, which reads it again.
import { useBotPanelFolded } from '@/components/bots/use-bot-panel-fold'
import { BOT_GOAL_KINDS } from '../../../shared/bots/bot-change-scope'
import { createBotHostPerBotRead } from './bot-host-per-bot-read'
import { callBotRpc, type BotRef } from './bot-hosts'

type UpNextCount = { suggestions: number; briefed: number }

const upNextCounts = createBotHostPerBotRead<
  UpNextCount,
  // `unseen` holds both, for a client that shows one number; `briefed` is absent from an older host.
  { unseen: Record<string, number>; briefed?: Record<string, number> }
>({
  method: 'bots.upNext.unseen',
  kinds: BOT_GOAL_KINDS,
  pick: ({ unseen, briefed = {} }) =>
    Object.fromEntries(
      Object.entries(unseen).map(([botId, count]) => {
        const proposals = briefed[botId] ?? 0
        return [botId, { suggestions: Math.max(0, count - proposals), briefed: proposals }]
      })
    ),
  same: (a, b) => a.suggestions === b.suggestions && a.briefed === b.briefed
})

/**
 * The bot's new Up next suggestions; 0 when none, from a host that doesn't count them, or while the owner
 * keeps its Suggestions folded: they stay unseen until opened, without a count that never clears.
 */
export function useBotUpNextUnseen(bot: BotRef | null): number {
  const count = upNextCounts.useValue(bot)?.suggestions ?? 0
  return useBotPanelFolded(bot?.id ?? null, 'suggestions') ? 0 : count
}

/** The proposals in the bot's briefings its owner has not answered; 0 for any but a Superagent. */
export function useBotBriefed(bot: BotRef | null): number {
  return upNextCounts.useValue(bot)?.briefed ?? 0
}

/** The owner saw the bot's Up next; its host stops counting what it lists as new. */
export async function markBotUpNextSeen(bot: BotRef): Promise<void> {
  try {
    await callBotRpc(bot, 'bots.upNext.seen', { botId: bot.id })
  } catch {}
  void upNextCounts.read(bot.hostId)
}

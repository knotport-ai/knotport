import { useAppStore } from '@/store'
import type { BotRef } from '@/lib/bot-hosts'
import { botItemActivityMarkKey } from '../../../../../shared/bots/bot-item-activity-marks'

/** Records the item detail's visible frontier immediately and lets the existing host sync send it. */
export function acknowledgeBotItem(bot: BotRef, uid: string, event: number): void {
  const key = botItemActivityMarkKey(bot.hostId, bot.id, uid)
  const state = useAppStore.getState()
  const { unread, ...previous } = state.botItemActivityMarks[key] ?? {}
  if (event > 0 && (event > (previous.seen ?? 0) || (unread !== undefined && unread <= event))) {
    state.applyBotItemActivityMarks({
      [key]: {
        ...previous,
        seen: Math.max(event, previous.seen ?? 0),
        ...(unread !== undefined && unread > event ? { unread } : {})
      }
    })
  }
}

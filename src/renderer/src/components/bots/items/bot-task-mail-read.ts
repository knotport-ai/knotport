// Use the item's own receipt. A visit to a list can advance its global cursor without opening this item.
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import { botItemActivityMarkKey } from '../../../../../shared/bots/bot-item-activity-marks'
import { useSyncExternalStore } from 'react'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'

const listeners = new Set<() => void>()
const fallback = new Map<string, number>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}
const keyOf = (bot: BotRef, uid: string) => `task-mail-read:${botRefKey(bot)}:${uid}`

function seen(key: string) {
  try {
    return Math.max(Number(localStorage.getItem(key)) || 0, fallback.get(key) ?? 0)
  } catch {
    return fallback.get(key) ?? 0
  }
}

export function markTaskMailRead(bot: BotRef, uid: string, event: number) {
  const key = keyOf(bot, uid)
  if (event <= seen(key)) {
    return
  }
  try {
    localStorage.setItem(key, String(event))
  } catch {
    fallback.set(key, event)
  }
  listeners.forEach((notify) => notify())
}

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
  markTaskMailRead(bot, uid, event)
}

export function useUnreadTaskMail(
  bot: Pick<Bot, 'id' | 'hostId' | 'itemActivityMarks'>,
  uid: string,
  event?: number
): boolean {
  const key = botItemActivityMarkKey(bot.hostId, bot.id, uid)
  const local = useAppStore((state) => state.botItemActivityMarks[key])
  const host = bot.itemActivityMarks?.[uid]
  const stored = useSyncExternalStore(subscribe, () => seen(keyOf(bot, uid)))
  const mark = local ?? host
  return Boolean(
    event &&
    (mark?.unread === event || event > Math.max(mark?.seen ?? 0, mark?.cleared ?? 0, stored))
  )
}

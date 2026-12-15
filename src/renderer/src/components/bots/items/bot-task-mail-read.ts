// A bot's shared activity cursor advances on list reads. A task update instead stays
// unread until its own history is displayed, even when another task is opened first.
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

export function useUnreadTaskMail(bot: BotRef, uid: string, event?: number) {
  return useSyncExternalStore(subscribe, () => Boolean(event && event > seen(keyOf(bot, uid))))
}

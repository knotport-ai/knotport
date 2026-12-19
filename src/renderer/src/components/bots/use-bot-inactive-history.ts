// Tracks recently opened bot chats and provides live 72h inactivity options shared by the sidebar
// and History tab so unpinned chats inactive for >= 3 days move cleanly to History and return the
// moment they are opened, pinned, or receive new activity.
import { useMemo, useSyncExternalStore } from 'react'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatInactiveOptions } from '../../../../shared/bots/bot-chat-archive'
import { BOT_CHAT_INACTIVE_HISTORY_MS } from '../../../../shared/bots/bot-chat-auto-archive-days'
import { useBotChatArchives } from './use-chat-topics'
import type { BotHomeFrontTab } from './use-bot-sidebar-older-chats'

/** How often the inactivity clock advances; aligns with the older-chats clock to avoid extra wakes. */
const INACTIVE_HISTORY_CLOCK_MS = 5 * 60_000

const MAX_OPENED_ENTRIES = 500
let openedMap: ReadonlyMap<string, number> = new Map()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function snapshot(): ReadonlyMap<string, number> {
  return openedMap
}

/** Records that the user opened this chat in the current session so an inactive chat clicked from
 *  History returns to the active sidebar immediately. */
export function markBotChatOpened(sessionId: string, at: number = Date.now()): void {
  if (!sessionId || !Number.isFinite(at) || at <= 0) {
    return
  }
  const prev = openedMap.get(sessionId) ?? 0
  if (at <= prev) {
    return
  }
  const next = new Map(openedMap)
  next.delete(sessionId)
  next.set(sessionId, at)
  if (next.size > MAX_OPENED_ENTRIES) {
    const oldest = next.keys().next().value
    if (oldest !== undefined) {
      next.delete(oldest)
    }
  }
  openedMap = next
  emit()
}

/** Clears recorded open timestamps between unit tests. */
export function resetBotChatsOpenedForTests(): void {
  if (openedMap.size === 0) {
    return
  }
  openedMap = new Map()
  emit()
}

export function useBotChatOpenedAt(): ReadonlyMap<string, number> {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function useBotChatInactiveOptions(
  bot: Bot | null,
  front?: BotHomeFrontTab | null
): BotChatInactiveOptions {
  const archives = useBotChatArchives(bot)
  const openedAt = useBotChatOpenedAt()
  const now = useNow(INACTIVE_HISTORY_CLOCK_MS, bot !== null)
  const frontSessionId =
    bot && front && (!front.executionHostId || front.executionHostId === bot.hostId)
      ? front.entityId
      : null
  return useMemo(
    () => ({
      now,
      inactiveMs: BOT_CHAT_INACTIVE_HISTORY_MS,
      restored: archives?.restored,
      openedAt,
      activeSessionIds: frontSessionId ? new Set([frontSessionId]) : undefined
    }),
    [now, archives?.restored, openedAt, frontSessionId]
  )
}

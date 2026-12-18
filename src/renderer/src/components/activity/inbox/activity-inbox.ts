// Activity as an inbox (app rail on): it lists what is addressed to you, requests only you can move and
// outcomes, read or not, until you clear them; never work that is merely running. Live progress stays on workspace cards.
// What is unread is decided once, on the rows themselves (`activity-unread-projection`); nothing here re-derives it.
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { Bot } from '../../../../../shared/bot-types'
import {
  readBotHostIds,
  readBotHostListed,
  readBotHostState,
  readBotItemsNeedingOwner,
  readBots,
  readHostBots,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import { subscribeBotItemsSeen } from '@/lib/bot-items-seen'
import { activityThreadStatusId } from '../threads/activity-thread-presentation'
import type { AgentPaneThread } from '../threads/activity-thread-types'

const ASK_STATUSES: ReadonlySet<string> = new Set(['waiting', 'blocked', 'permission'])
const OUTCOME_STATUSES: ReadonlySet<string> = new Set(['done', 'failed', 'unconfirmed'])

export type ActivityInboxKind = 'ask' | 'outcome'

/**
 * Where a thread sits in the inbox: an ask waits on you; an outcome is a finished turn. Running, idle and stopped work
 * is never listed (null); its live progress stays on the workspace cards.
 */
export function activityInboxKind(thread: AgentPaneThread): ActivityInboxKind | null {
  if (isChildWorkerThread(thread)) {
    return null
  }
  if (thread.migrationUnsupportedPtyId !== undefined) {
    return 'ask'
  }
  const status = activityThreadStatusId(thread)
  if (ASK_STATUSES.has(status)) {
    // A wait whose agent went quiet stays listed once read, like any read row, until you clear it.
    return 'ask'
  }
  return OUTCOME_STATUSES.has(status) ? 'outcome' : null
}

/**
 * An agent blocked on you right now (a live question or permission ask, or a pane that must be restarted): a to-do,
 * like an access request. It stays listed, and counted, until it is answered, read or not; Mark all read
 * leaves it alone. Only a wait whose agent went quiet is news that leaves once read.
 */
export function isActivityInboxToDo(thread: AgentPaneThread): boolean {
  if (thread.migrationUnsupportedPtyId !== undefined) {
    return !isChildWorkerThread(thread)
  }
  return (
    activityInboxKind(thread) === 'ask' &&
    (thread.currentAgentState === 'waiting' || thread.currentAgentState === 'blocked')
  )
}

/** A dispatched worker reports to its coordinator, not to you; its coordinator's row speaks for it. */
export function isChildWorkerEntry(
  entry: Pick<AgentStatusEntry, 'orchestration'> | null | undefined
): boolean {
  return entry?.orchestration !== undefined
}

function isChildWorkerThread(thread: AgentPaneThread): boolean {
  return (
    isChildWorkerEntry(thread.currentAgentEntry) ||
    isChildWorkerEntry(thread.paneEntry) ||
    isChildWorkerEntry(thread.latestEvent?.entry)
  )
}

/** Subscribes to both the bot catalog (counts and host seen marks) and this window's own seen marks. */
export function subscribeToBotsAndSeen(listener: () => void): () => void {
  const unsubscribeBots = subscribeToBotChanges(listener)
  const unsubscribeSeen = subscribeBotItemsSeen(listener)
  return () => {
    unsubscribeBots()
    unsubscribeSeen()
  }
}

export type ActivityInboxBot = { bot: Bot; count: number }

// A paused bot shows nothing on its own row either; an offline host's counts are stale.
function botNeedsYou(bot: Bot): number {
  if (bot.paused || readBotHostState(bot.hostId) !== 'live') {
    return 0
  }
  return readBotItemsNeedingOwner(bot) ?? 0
}

/** Bots with tasks needing you, from counts the bot list already holds (no fetch). */
export function readActivityInboxBots(botsEnabled: boolean): ActivityInboxBot[] {
  const result: ActivityInboxBot[] = []
  if (!botsEnabled) {
    return result
  }
  for (const bot of readBots()) {
    const count = botNeedsYou(bot)
    if (count > 0) {
      result.push({ bot, count })
    }
  }
  return result
}

/**
 * Whether the bot's live host has read its list and no longer lists the bot. Not a paused bot, a bot with no
 * Needs you count (which excludes snoozed items), nor an offline or unlisted host's: those come back.
 * Nor any bot of an empty list, which a host without its store answers.
 */
export function isBotDroppedByLiveHost(hostId: string, botId: string): boolean {
  const host = readBotHostIds().find((id) => id === hostId)
  if (host === undefined || readBotHostState(host) !== 'live' || !readBotHostListed(host)) {
    return false
  }
  const bots = readHostBots(host)
  return bots.length > 0 && !bots.some((bot) => bot.id === botId)
}

/**
 * A request you can still answer: its host is live (the store keeps a disconnected host's), its bot is one this
 * window lists (as the request toast requires), and it hasn't expired. A request is a to-do, not news: it stays
 * listed, and counted, until it is decided or expires.
 */
export function isLiveAccessRequest(request: HostAccessRequest, now: number = Date.now()): boolean {
  return (
    readBotHostState(request.hostId) === 'live' &&
    request.expiresAt > now &&
    readBots().some((bot) => bot.id === request.botId && bot.hostId === request.hostId)
  )
}

/** When the first of these requests expires, so a reader re-checks then; null for none. */
export function nextAccessRequestExpiry(
  requests: readonly HostAccessRequest[],
  now: number
): number | null {
  let next: number | null = null
  for (const request of requests) {
    if (request.expiresAt > now && (next === null || request.expiresAt < next)) {
      next = request.expiresAt
    }
  }
  return next
}

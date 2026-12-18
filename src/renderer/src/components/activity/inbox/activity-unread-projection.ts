// The one unread Activity projection. Unreads lists a row when `isListedUnderActivityUnreads` says so; with
// nothing opened, kept or filtered, those rows are `selectActivityUnreadEntries`. The rail's bell number, the
// inbox's Unreads view and its Mark all read all read this one list (published by `ActivityUnreadProjectionHost`),
// so a number on the bell is always a row you can open, and "You're all caught up" always comes with no number
// at all. The Dock and menu bar add unread conversations to this count (`UnreadDockBadgeSync`); the bell never.
import { create } from 'zustand'
import type { Bot } from '../../../../../shared/bot-types'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import type { AgentEntry } from './activity-inbox-agent-entries'
import type { BotItemsByBot } from './activity-inbox-bot-item-reads'
import type { ActivityInboxEntry } from './activity-inbox-entries'
import {
  isActivityInboxEntryNews,
  isActivityInboxEntryUnread,
  needsActivityInboxAttention
} from './activity-inbox-entry-state'

/** Whether Unreads lists `entry`: a row kept only because it was opened (`gone`) is not news to count. */
export function isListedUnderActivityUnreads(entry: ActivityInboxEntry): boolean {
  return !entry.gone && needsActivityInboxAttention(entry)
}

/** The rows Unreads shows with nothing opened, kept or filtered: the unread Activity every surface counts. */
export function selectActivityUnreadEntries(
  entries: readonly ActivityInboxEntry[]
): ActivityInboxEntry[] {
  return entries.filter((entry) => !entry.openedOnly && isListedUnderActivityUnreads(entry))
}

/** Whether Mark all read has a row to read: unread news among the unread rows (a to-do is answered, not read). */
export function hasActivityUnreadNews(unread: readonly ActivityInboxEntry[]): boolean {
  return unread.some(
    (entry) => isActivityInboxEntryNews(entry) && isActivityInboxEntryUnread(entry)
  )
}

/** The count the bell shows (and the Dock adds unread conversations to): every unread row plus the approval cards above them. */
export function countActivityUnread(
  unread: readonly ActivityInboxEntry[],
  approvals: number
): number {
  return unread.length + approvals
}

export type ActivityUnreadProjection = {
  /** Every row the inbox lists with no row opened: agents, bots' items, access and friend requests. */
  entries: readonly ActivityInboxEntry[]
  /** `selectActivityUnreadEntries(entries)`: what Unreads shows. */
  unread: readonly ActivityInboxEntry[]
  /** Pending connector approvals, shown above the rows and counted with them. */
  approvals: number
  /** `countActivityUnread(unread, approvals)`. */
  count: number
  /** A counted bot's items are still being read: rows may still land, so the inbox says nothing yet. */
  pending: boolean
  /** The agent rows among `entries`, and a bot's unread finished turns, which Mark all read reads though none is listed. */
  agentEntries: readonly AgentEntry[]
  hiddenUnread: readonly AgentPaneThread[]
  /** Each counted bot's items as last reported; the inbox reads and re-marks through these. */
  itemsByBot: BotItemsByBot
  /** The threads the agent rows were built from; the inbox keeps the row it opened by its pane. */
  allThreads: readonly AgentPaneThread[]
  /** The bots the rows name; empty with bots off. */
  bots: readonly Bot[]
}

const NO_ENTRIES: readonly ActivityInboxEntry[] = []
const NO_AGENT_ENTRIES: readonly AgentEntry[] = []
const NO_THREADS: readonly AgentPaneThread[] = []
const NO_BOTS: readonly Bot[] = []
const NO_ITEMS: BotItemsByBot = new Map()

/** Before the host publishes: nothing unread, nothing pending. */
export const EMPTY_ACTIVITY_UNREAD_PROJECTION: ActivityUnreadProjection = {
  entries: NO_ENTRIES,
  unread: NO_ENTRIES,
  approvals: 0,
  count: 0,
  pending: false,
  agentEntries: NO_AGENT_ENTRIES,
  hiddenUnread: NO_THREADS,
  itemsByBot: NO_ITEMS,
  allThreads: NO_THREADS,
  bots: NO_BOTS
}

export const useActivityUnreadProjection = create<ActivityUnreadProjection>(
  () => EMPTY_ACTIVITY_UNREAD_PROJECTION
)

/** Replaces the projection; only `ActivityUnreadProjectionHost` (and tests) write it. */
export function publishActivityUnreadProjection(next: ActivityUnreadProjection): void {
  useActivityUnreadProjection.setState(next, true)
}

export function resetActivityUnreadProjectionForTest(): void {
  publishActivityUnreadProjection(EMPTY_ACTIVITY_UNREAD_PROJECTION)
}

export const selectActivityUnreadCount = (projection: ActivityUnreadProjection): number =>
  projection.count

// The Start page writes to a bot's Home chat or a group's main room.
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotSidebarEntry } from '../../../../shared/bots/bot-sidebar-entries'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { isDefaultSuperagent } from '../../../../shared/bots/default-bots'
import { isBotPinnedAtTop } from '../../../../shared/bots/chief-of-staff-policy'
import { isBotPinned } from '../sidebar/sidebar-pin-sorting'

export type StartConversation = BotSidebarEntry<Bot, BotGroup, FolderWorkspace>

/** When someone last talked in it; null when nobody has yet. A Home's activity starts at its
 *  creation, so a bot counts once its chat has opened. */
export function conversationActiveAt(entry: StartConversation): number | null {
  if (entry.kind === 'group') {
    return entry.group.latest?.at ?? null
  }
  return entry.bot.chatSessionId === null ? null : entry.home.lastActivityAt
}

/** The `limit` conversations last talked in, newest first. */
function recentConversations<T extends StartConversation>(
  entries: readonly T[],
  limit: number
): T[] {
  return entries
    .flatMap((entry) => {
      const at = conversationActiveAt(entry)
      return at === null ? [] : [{ entry, at }]
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map(({ entry }) => entry)
}

/** The local Superagent takes precedence over pinned and recent bots on startup. */
export function defaultLandingBot(
  entries: readonly StartConversation[],
  pinnedBotIds: readonly string[] = []
): Bot | null {
  const bots = entries.filter((entry): entry is Extract<StartConversation, { kind: 'bot' }> => {
    return entry.kind === 'bot'
  })
  return (
    bots.find((entry) => isDefaultSuperagent(entry.bot))?.bot ??
    bots.find((entry) => isBotPinnedAtTop(entry.bot))?.bot ??
    (pinnedBotIds.length > 0
      ? bots.find((entry) => isBotPinned(pinnedBotIds, entry.bot))?.bot
      : undefined) ??
    recentConversations(bots, 1)[0]?.bot ??
    bots[0]?.bot ??
    null
  )
}

/** The composer and the startup Home use the same default. */
export function defaultStartRecipient(
  entries: readonly StartConversation[],
  pinnedBotIds: readonly string[] = []
): StartConversation | null {
  const bot = defaultLandingBot(entries, pinnedBotIds)
  return entries.find((entry) => entry.kind === 'bot' && entry.bot === bot) ?? null
}

export function conversationName(entry: StartConversation): string {
  return entry.kind === 'bot' ? entry.bot.name : entry.group.name
}

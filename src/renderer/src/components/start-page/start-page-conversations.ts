// The Start page writes to a bot's Home chat or a group's main room.
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotSidebarEntry } from '../../../../shared/bots/bot-sidebar-entries'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { DEFAULT_BOTS } from '../../../../shared/bots/default-bots'
import { isBotPinnedAtTop } from '../../../../shared/bots/chief-of-staff-policy'
import { isBotPinned } from '../sidebar/sidebar-pin-sorting'

export type StartConversation = BotSidebarEntry<Bot, BotGroup, FolderWorkspace>

const ASK_ANYTHING_NAME = DEFAULT_BOTS.find((bot) => bot.id === 'ask-anything')?.name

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

/** Top pinned bot (e.g. Tomorrow), user-pinned bot, most recently active bot, Ask me anything, then first bot; null with no bot. */
export function defaultLandingBot(
  entries: readonly StartConversation[],
  pinnedBotIds: readonly string[] = []
): Bot | null {
  const bots = entries.filter((entry): entry is Extract<StartConversation, { kind: 'bot' }> => {
    return entry.kind === 'bot'
  })
  return (
    bots.find((entry) => isBotPinnedAtTop(entry.bot))?.bot ??
    (pinnedBotIds.length > 0
      ? bots.find((entry) => isBotPinned(pinnedBotIds, entry.bot))?.bot
      : undefined) ??
    recentConversations(bots, 1)[0]?.bot ??
    bots.find((entry) => entry.bot.name === ASK_ANYTHING_NAME)?.bot ??
    bots[0]?.bot ??
    null
  )
}

/** Ask me anything; renamed or deleted, the bot last talked to, else the first bot; null with no bot. */
export function defaultStartRecipient(
  entries: readonly StartConversation[]
): StartConversation | null {
  const bots = entries.filter((entry) => entry.kind === 'bot')
  return (
    bots.find((entry) => entry.bot.name === ASK_ANYTHING_NAME) ??
    recentConversations(bots, 1)[0] ??
    bots[0] ??
    null
  )
}

export function conversationName(entry: StartConversation): string {
  return entry.kind === 'bot' ? entry.bot.name : entry.group.name
}

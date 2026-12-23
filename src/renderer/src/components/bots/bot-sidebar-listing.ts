// Which bots and groups the sidebar lists, and their pin order: one rule for the lists and the unread badge.
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotSidebarEntry } from '../../../../shared/bots/bot-sidebar-entries'
import { filterBotSidebarEntriesByHost } from '../../../../shared/bots/bot-sidebar-host-filter'
import {
  arrangeBotSidebarEntries,
  withoutSharedBots,
  type BotSidebarEntryActivity,
  type BotSidebarView
} from '../../../../shared/bots/bot-sidebar-view'
import { isBotPinnedAtTop } from '../../../../shared/bots/chief-of-staff-policy'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { partitionPinnedFirst } from '../../../../shared/sidebar-pins'
import { isBotPinned, isLegacyBotGroupPinned } from '@/components/sidebar/sidebar-pin-sorting'

type Entry = BotSidebarEntry<Bot, BotGroup, FolderWorkspace>

/** The entries Bot options and the Hosts filter leave, in the chosen order. */
export function listBotSidebarEntries<E extends Entry>(
  entries: readonly E[],
  view: BotSidebarView,
  visibleHostIds: readonly ExecutionHostId[] | null,
  isShared: (hostId: ExecutionHostId) => boolean,
  activityOf: (entry: E) => BotSidebarEntryActivity
): E[] {
  return arrangeBotSidebarEntries(
    withoutSharedBots(
      filterBotSidebarEntriesByHost(entries, visibleHostIds, isShared),
      view,
      (entry) => entry.kind === 'bot' && isShared(entry.bot.hostId)
    ),
    view,
    activityOf
  )
}

/** Pinned rows first, and a bot that always leads ahead of those. */
export function pinBotSidebarEntries<E extends Entry>(
  entries: readonly E[],
  pinnedBotIds: readonly string[],
  pinnedGroupIds: readonly string[]
): E[] {
  const withUserPins = partitionPinnedFirst(entries, (entry) =>
    entry.kind === 'bot'
      ? isBotPinned(pinnedBotIds, entry.bot)
      : isLegacyBotGroupPinned(pinnedGroupIds, entry.group)
  )
  return partitionPinnedFirst(
    withUserPins,
    (entry) => entry.kind === 'bot' && isBotPinnedAtTop(entry.bot)
  )
}

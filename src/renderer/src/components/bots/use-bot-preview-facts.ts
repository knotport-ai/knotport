import { useMemo, useSyncExternalStore } from 'react'
import { useMessageCounts } from '@/attention/unread/message-counts'
import {
  readBotHostState,
  readBotItemsNeedingOwner,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import { botPreviewFacts } from '../../../../shared/bots/bot-collapsed-preview'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { getFolderWorkspaceHostIdentity } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import type { BotHomeWorkersEntry } from './use-bot-sidebar-arrangement'
const EMPTY_WORKER_STATUSES: readonly WorktreeStatus[] = []

/** What each bot row says at a glance: working, unread, or waiting for its owner. */
export function useBotPreviewFacts(
  rows: { bot: Bot; home: FolderWorkspace }[],
  homeWorkersByHostIdentity: ReadonlyMap<string, BotHomeWorkersEntry>
) {
  const readItemsAttention = (): string =>
    rows
      .filter(
        ({ bot }) =>
          !bot.paused &&
          readBotHostState(bot.hostId) === 'live' &&
          (readBotItemsNeedingOwner(bot) ?? 0) > 0
      )
      .map(({ bot }) => botSidebarEntryKey(bot))
      .join('\n')
  const itemAttentionKeys = useSyncExternalStore(
    subscribeToBotChanges,
    readItemsAttention,
    readItemsAttention
  )
  const itemsAttention = useMemo(() => new Set(itemAttentionKeys.split('\n')), [itemAttentionKeys])
  // Home's flag alone misses a reply in a side chat, which the row's pill and the Chats badge count.
  const unreadKeys = useMessageCounts((s) =>
    rows
      .map(({ bot }) => botSidebarEntryKey(bot))
      .filter((key) => (s.rows.get(key) ?? 0) > 0)
      .join('\n')
  )
  const chatsUnread = useMemo(() => new Set(unreadKeys.split('\n')), [unreadKeys])
  return useMemo(
    () =>
      rows.map(({ bot, home }) => {
        const entry = homeWorkersByHostIdentity.get(getFolderWorkspaceHostIdentity(home))
        const facts = botPreviewFacts({
          own: entry?.own ?? 'inactive',
          workspaces: entry?.workerStatuses ?? EMPTY_WORKER_STATUSES,
          homeUnread: home.isUnread || chatsUnread.has(botSidebarEntryKey(bot)),
          paused: bot.paused
        })
        return {
          ...facts,
          bot,
          home,
          attention: facts.attention || itemsAttention.has(botSidebarEntryKey(bot))
        }
      }),
    [rows, homeWorkersByHostIdentity, itemsAttention, chatsUnread]
  )
}

// Resolves non-child workspaces (e.g. repo main checkouts, folder workspaces) referenced by a bot's
// chat tree so they appear under their originating Bot -> Chat -> Item in the sidebar.
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { Bot } from '../../../../shared/bot-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { BotChatTree } from './use-bot-chat-tree'

export function useBotSidebarExtraWorkspaces(
  bot: Bot,
  knownWorkspaces: readonly Worktree[],
  chatTree: Pick<BotChatTree, 'chats' | 'workspaceChats'>
): Worktree[] {
  const referencedWorktreeIds = useMemo(() => {
    const knownIds = new Set(knownWorkspaces.map((worktree) => worktree.id))
    const homeKey = folderWorkspaceKey(bot.folderWorkspaceId)
    const missing = new Set<string>()
    const collect = (id: string | undefined): void => {
      if (id && id !== homeKey && !knownIds.has(id)) {
        missing.add(id)
      }
    }
    for (const id of Object.keys(chatTree.workspaceChats)) {
      collect(id)
    }
    for (const chat of chatTree.chats) {
      for (const worker of [...chat.running, ...chat.finished]) {
        collect(worker.worktreeId)
      }
    }
    return [...missing]
  }, [knownWorkspaces, bot.folderWorkspaceId, chatTree.workspaceChats, chatTree.chats])

  return useAppStore(
    useShallow((state): Worktree[] => {
      if (referencedWorktreeIds.length === 0) {
        return []
      }
      const catalog = {
        repos: state.repos,
        projectGroups: state.projectGroups,
        worktreesByRepo: selectWorktreesByRepo(state),
        folderWorkspaces: selectFolderWorkspaces(state),
        detectedWorktreesByRepo: selectDetectedWorktreesByRepo(state),
        floatingWorkspacePath: state.floatingWorkspacePath
      }
      const found: Worktree[] = []
      for (const id of referencedWorktreeIds) {
        const match =
          findKnownWorktreeById(catalog, id, bot.hostId) ?? findKnownWorktreeById(catalog, id)
        // A finished worker's own folder is archived once its report is read: its line goes, and the
        // worker keeps a row of its own like any other without a workspace.
        if (match && !match.isArchived) {
          found.push(match)
        }
      }
      return found
    })
  )
}

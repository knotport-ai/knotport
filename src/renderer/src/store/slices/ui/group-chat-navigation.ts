import { flashConversationPaneRim } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import { conversationOriginKey } from './conversation-associated-tabs'
import type { UISliceGet, UISliceSet } from './ui-slice-contract'
import {
  appendHistoryEntry,
  findPrevLiveWorktreeHistoryIndex
} from './workspace-navigation-history'

export type GroupChatTarget = { accountId: AccountId; conversationId: ConversationId }

export type GroupChatOpenOptions = {
  /** Rim-flash the group pane even when switching from another view. */
  flashPane?: boolean
}

export type GroupChatNavigation = {
  activeGroupChat: GroupChatTarget | null
  groupChatTabs: { accountId: AccountId; conversationIds: readonly ConversationId[] } | null
  openGroupChat: (target: GroupChatTarget, options?: GroupChatOpenOptions) => void
  closeGroupChatTab: (target: GroupChatTarget) => void
  closeGroupChat: () => void
}

export function createGroupChatNavigation(set: UISliceSet, get: UISliceGet): GroupChatNavigation {
  return {
    activeGroupChat: null,
    groupChatTabs: null,
    openGroupChat: (target, options) => {
      const originKey = conversationOriginKey({
        kind: 'group',
        accountId: target.accountId,
        originId: target.conversationId
      })
      const prev = get()
      const prevAssoc = prev.activeAssociatedTabByConversation[originKey] ?? null
      const prevThread = prev.activeConversationThreadByKey[originKey] ?? null
      if (
        prev.activeView === 'group-chat' &&
        prev.activeGroupChat?.accountId === target.accountId &&
        prev.activeGroupChat.conversationId === target.conversationId &&
        prevAssoc === null &&
        prevThread === null
      ) {
        if (!prev.isNavigatingHistory) {
          flashConversationPaneRim(originKey)
        }
        return
      }
      set((state) => {
        const { activeGroupChat, activeView, groupChatTabs } = state
        const activeAssoc = state.activeAssociatedTabByConversation[originKey] ?? null
        const activeThread = state.activeConversationThreadByKey[originKey] ?? null
        if (
          activeView === 'group-chat' &&
          activeGroupChat?.accountId === target.accountId &&
          activeGroupChat.conversationId === target.conversationId &&
          activeAssoc === null &&
          activeThread === null
        ) {
          return state
        }
        const openIds =
          groupChatTabs?.accountId === target.accountId ? groupChatTabs.conversationIds : []
        // Extract only changed history fields so appendHistoryEntry's no-op return of `state` never clobbers cleared thread/associated keys.
        const historyUpdate = state.isNavigatingHistory
          ? null
          : appendHistoryEntry(state, { kind: 'group-chat', ...target })
        const historyPatch =
          historyUpdate && historyUpdate !== state
            ? {
                worktreeNavHistory: historyUpdate.worktreeNavHistory,
                worktreeNavHistoryIndex: historyUpdate.worktreeNavHistoryIndex
              }
            : {}
        return {
          activeView: 'group-chat',
          activeGroupChat: target,
          groupChatTabs: {
            accountId: target.accountId,
            conversationIds: openIds.includes(target.conversationId)
              ? openIds
              : [...openIds, target.conversationId]
          },
          ...(activeAssoc !== null
            ? {
                activeAssociatedTabByConversation: {
                  ...state.activeAssociatedTabByConversation,
                  [originKey]: null
                }
              }
            : {}),
          ...(activeThread !== null
            ? {
                activeConversationThreadByKey: {
                  ...state.activeConversationThreadByKey,
                  [originKey]: null
                }
              }
            : {}),
          ...historyPatch
        }
      })
      if (options?.flashPane && !prev.isNavigatingHistory) {
        flashConversationPaneRim(originKey)
      }
    },
    closeGroupChatTab: ({ accountId, conversationId }) => {
      const { activeGroupChat, activeView, groupChatTabs } = get()
      if (!groupChatTabs || groupChatTabs.accountId !== accountId) {
        return
      }
      const index = groupChatTabs.conversationIds.indexOf(conversationId)
      if (index === -1) {
        return
      }
      const conversationIds = groupChatTabs.conversationIds.filter((id) => id !== conversationId)
      set({ groupChatTabs: conversationIds.length ? { accountId, conversationIds } : null })
      if (activeView !== 'group-chat' || activeGroupChat?.conversationId !== conversationId) {
        return
      }
      const adjacent = conversationIds[Math.min(index, conversationIds.length - 1)]
      if (adjacent) {
        get().openGroupChat({ accountId, conversationId: adjacent })
      } else {
        get().closeGroupChat()
      }
    },
    closeGroupChat: () => {
      const previous = findPrevLiveWorktreeHistoryIndex(get())
      set({
        activeView: 'terminal',
        activeGroupChat: null,
        ...(previous !== null ? { worktreeNavHistoryIndex: previous } : {})
      })
    }
  }
}

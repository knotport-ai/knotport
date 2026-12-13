import { flashConversationPaneRim } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import type { AccountId } from '../../../../../shared/conversations/people'
import { conversationOriginKey } from './conversation-associated-tabs'
import type { UISliceGet, UISliceSet } from './ui-slice-contract'
import {
  appendHistoryEntry,
  findPrevLiveWorktreeHistoryIndex
} from './workspace-navigation-history'

export type ContactChatTarget = { accountId: AccountId; personId: AccountId }

export type ContactChatOpenOptions = {
  /** Rim-flash the chat pane even when switching from another view. */
  flashPane?: boolean
}

export type ContactChatNavigation = {
  activeContactChat: ContactChatTarget | null
  contactChatTabs: { accountId: AccountId; personIds: readonly AccountId[] } | null
  openContactChat: (target: ContactChatTarget, options?: ContactChatOpenOptions) => void
  closeContactChatTab: (target: ContactChatTarget) => void
  closeContactChat: () => void
}

export function createContactChatNavigation(
  set: UISliceSet,
  get: UISliceGet
): ContactChatNavigation {
  return {
    activeContactChat: null,
    contactChatTabs: null,
    openContactChat: (target, options) => {
      const originKey = conversationOriginKey({
        kind: 'people',
        accountId: target.accountId,
        originId: target.personId
      })
      const prev = get()
      const prevAssoc = prev.activeAssociatedTabByConversation[originKey] ?? null
      const prevThread = prev.activeConversationThreadByKey[originKey] ?? null
      if (
        prev.activeView === 'contact-chat' &&
        prev.activeContactChat?.accountId === target.accountId &&
        prev.activeContactChat.personId === target.personId &&
        prevAssoc === null &&
        prevThread === null
      ) {
        if (!prev.isNavigatingHistory) {
          flashConversationPaneRim(originKey)
        }
        return
      }
      set((state) => {
        const { activeContactChat, activeView, contactChatTabs } = state
        const activeAssoc = state.activeAssociatedTabByConversation[originKey] ?? null
        const activeThread = state.activeConversationThreadByKey[originKey] ?? null
        if (
          activeView === 'contact-chat' &&
          activeContactChat?.accountId === target.accountId &&
          activeContactChat.personId === target.personId &&
          activeAssoc === null &&
          activeThread === null
        ) {
          return state
        }
        const openIds =
          contactChatTabs?.accountId === target.accountId ? contactChatTabs.personIds : []
        // Extract only changed history fields so appendHistoryEntry's no-op return of `state` never clobbers cleared thread/associated keys.
        const historyUpdate = state.isNavigatingHistory
          ? null
          : appendHistoryEntry(state, { kind: 'contact-chat', ...target })
        const historyPatch =
          historyUpdate && historyUpdate !== state
            ? {
                worktreeNavHistory: historyUpdate.worktreeNavHistory,
                worktreeNavHistoryIndex: historyUpdate.worktreeNavHistoryIndex
              }
            : {}
        return {
          activeView: 'contact-chat',
          activeContactChat: target,
          contactChatTabs: {
            accountId: target.accountId,
            personIds: openIds.includes(target.personId) ? openIds : [...openIds, target.personId]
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
    closeContactChatTab: ({ accountId, personId }) => {
      const { activeContactChat, activeView, contactChatTabs } = get()
      if (!contactChatTabs || contactChatTabs.accountId !== accountId) {
        return
      }
      const index = contactChatTabs.personIds.indexOf(personId)
      if (index === -1) {
        return
      }
      const personIds = contactChatTabs.personIds.filter((id) => id !== personId)
      set({ contactChatTabs: personIds.length ? { accountId, personIds } : null })
      if (activeView !== 'contact-chat' || activeContactChat?.personId !== personId) {
        return
      }
      const adjacent = personIds[Math.min(index, personIds.length - 1)]
      if (adjacent) {
        get().openContactChat({ accountId, personId: adjacent })
      } else {
        get().closeContactChat()
      }
    },
    closeContactChat: () => {
      const previous = findPrevLiveWorktreeHistoryIndex(get())
      set({
        activeView: 'terminal',
        activeContactChat: null,
        ...(previous !== null ? { worktreeNavHistoryIndex: previous } : {})
      })
    }
  }
}

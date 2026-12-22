import { flashConversationPaneRim } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  flashConversationAssociatedTabRim,
  isConversationOriginActive,
  openConversationOriginChat
} from './conversation-origin-activation'
import type { UISliceGet, UISliceSet } from './ui-slice-contract'
import {
  clearPersistedConversationAssociatedTabs,
  persistAssociatedTabs,
  readPersistedAssociatedTabs
} from './conversation-associated-tabs-storage'
import {
  readPersistedConversationTabColors,
  updatePersistedConversationTabColors
} from './conversation-tab-colors'
import {
  persistSidebarExpanded,
  readPersistedSidebarExpanded
} from './conversation-threads-storage'

export { clearPersistedConversationAssociatedTabs }

export type ConversationOriginKind = 'people' | 'group'

export type ConversationOrigin = {
  kind: ConversationOriginKind
  accountId: AccountId
  /** `personId` for `'people'`, `conversationId` for `'group'`. */
  originId: string
  conversationId?: ConversationId | null
}

export type ConversationAssociatedTabKind =
  | 'agent-chat'
  | 'terminal'
  | 'browser'
  | 'editor'
  | 'document'

export type ConversationAssociatedTab = {
  id: string
  originKind: ConversationOriginKind
  accountId: AccountId
  originId: string
  conversationId: ConversationId | null
  kind: ConversationAssociatedTabKind
  title: string
  worktreeId: string
  tabId: string | null
  sessionId: string | null
  agent: TuiAgent | null
  botId: string | null
  botHostId: ExecutionHostId | null
  botName: string | null
  source: 'new-chat' | 'handoff' | 'tool' | 'file'
  inheritedContext: boolean
  createdAt: number
  updatedAt: number
}

export type ConversationAssociatedTabsSlice = {
  conversationAssociatedTabsByKey: Record<string, readonly ConversationAssociatedTab[]>
  activeAssociatedTabByConversation: Record<string, string | null>
  conversationSidebarExpandedByKey: Record<string, boolean>
  conversationTabColorsByKey: Record<string, string>
  setConversationTabColor: (tabKey: string, color: string | null) => void
  attachConversationTab: (tab: ConversationAssociatedTab, options?: { activate?: boolean }) => void
  selectConversationAssociatedTab: (
    origin: ConversationOrigin,
    associatedTabId: string | null
  ) => void
  renameConversationAssociatedTab: (
    originKey: string,
    associatedTabId: string,
    title: string
  ) => void
  updateConversationAssociatedTab: (
    originKey: string,
    associatedTabId: string,
    patch: Partial<
      Pick<
        ConversationAssociatedTab,
        'tabId' | 'sessionId' | 'title' | 'worktreeId' | 'conversationId'
      >
    >
  ) => void
  closeConversationAssociatedTab: (originKey: string, associatedTabId: string) => void
  toggleConversationSidebarExpanded: (originKey: string, next?: boolean) => void
}

export function conversationOriginKey(
  origin: Pick<ConversationOrigin, 'kind' | 'accountId' | 'originId'>
): string {
  return `${origin.kind}:${origin.accountId}:${origin.originId}`
}

export function createConversationAssociatedTabsSlice(
  set: UISliceSet,
  get: UISliceGet
): ConversationAssociatedTabsSlice {
  return {
    conversationAssociatedTabsByKey: readPersistedAssociatedTabs(),
    activeAssociatedTabByConversation: {},
    conversationSidebarExpandedByKey: readPersistedSidebarExpanded(),
    conversationTabColorsByKey: readPersistedConversationTabColors(),
    setConversationTabColor: (tabKey, color) => {
      set((state) => ({
        conversationTabColorsByKey: updatePersistedConversationTabColors(
          state.conversationTabColorsByKey,
          tabKey,
          color
        )
      }))
    },
    attachConversationTab: (tab, options) => {
      const key = conversationOriginKey({
        kind: tab.originKind,
        accountId: tab.accountId,
        originId: tab.originId
      })
      const activate = options?.activate !== false
      let resolvedId = tab.id
      set((state) => {
        const existing = state.conversationAssociatedTabsByKey[key] ?? []
        const duplicateIndex = existing.findIndex(
          (item) =>
            item.id === tab.id ||
            (tab.sessionId !== null && item.sessionId === tab.sessionId) ||
            (tab.tabId !== null && item.tabId === tab.tabId && item.worktreeId === tab.worktreeId)
        )
        const nextList =
          duplicateIndex === -1
            ? [...existing, tab]
            : existing.map((item, idx) => (idx === duplicateIndex ? { ...item, ...tab } : item))
        const nextByKey = {
          ...state.conversationAssociatedTabsByKey,
          [key]: nextList
        }
        persistAssociatedTabs(nextByKey)
        resolvedId = duplicateIndex === -1 ? tab.id : nextList[duplicateIndex]!.id
        return {
          conversationAssociatedTabsByKey: nextByKey,
          ...(activate
            ? {
                activeAssociatedTabByConversation: {
                  ...state.activeAssociatedTabByConversation,
                  [key]: resolvedId
                },
                ...(tab.source === 'file'
                  ? {}
                  : {
                      activeConversationThreadByKey: {
                        ...state.activeConversationThreadByKey,
                        [key]: null
                      }
                    })
              }
            : {})
        }
      })
      if (activate) {
        const state = get()
        const origin = {
          kind: tab.originKind,
          accountId: tab.accountId,
          originId: tab.originId
        } as const
        if (!isConversationOriginActive(state, origin)) {
          openConversationOriginChat(state, origin)
          set((current) => ({
            activeAssociatedTabByConversation: {
              ...current.activeAssociatedTabByConversation,
              [key]: resolvedId
            }
          }))
        }
      }
    },
    selectConversationAssociatedTab: (origin, associatedTabId) => {
      const key = conversationOriginKey(origin)
      const state = get()
      const isOriginActive = isConversationOriginActive(state, origin)
      const currentAssoc = state.activeAssociatedTabByConversation[key] ?? null
      const currentThread = state.activeConversationThreadByKey[key] ?? null
      if (associatedTabId === null) {
        if (isOriginActive && currentAssoc === null && currentThread === null) {
          if (!state.isNavigatingHistory) {
            flashConversationPaneRim(key)
          }
          return
        }
        openConversationOriginChat(state, origin)
        return
      }
      if (isOriginActive && currentAssoc === associatedTabId) {
        if (!state.isNavigatingHistory) {
          const tab = (state.conversationAssociatedTabsByKey[key] ?? []).find(
            (entry) => entry.id === associatedTabId
          )
          flashConversationAssociatedTabRim(associatedTabId, tab)
        }
        return
      }
      if (!isOriginActive) {
        openConversationOriginChat(state, origin)
      }
      const isFile = state.conversationAssociatedTabsByKey[key]?.some(
        (entry) => entry.id === associatedTabId && entry.source === 'file'
      )
      set((current) => ({
        activeAssociatedTabByConversation: {
          ...current.activeAssociatedTabByConversation,
          [key]: associatedTabId
        },
        ...(isFile
          ? {}
          : {
              activeConversationThreadByKey: {
                ...current.activeConversationThreadByKey,
                [key]: null
              }
            })
      }))
    },
    renameConversationAssociatedTab: (originKey, associatedTabId, title) => {
      const trimmed = title.trim()
      if (!trimmed) {
        return
      }
      get().updateConversationAssociatedTab(originKey, associatedTabId, { title: trimmed })
    },
    updateConversationAssociatedTab: (originKey, associatedTabId, patch) => {
      set((state) => {
        const existing = state.conversationAssociatedTabsByKey[originKey]
        if (!existing) {
          return state
        }
        const nextByKey = {
          ...state.conversationAssociatedTabsByKey,
          [originKey]: existing.map((item) =>
            item.id === associatedTabId ? { ...item, ...patch, updatedAt: Date.now() } : item
          )
        }
        persistAssociatedTabs(nextByKey)
        return { conversationAssociatedTabsByKey: nextByKey }
      })
    },
    closeConversationAssociatedTab: (originKey, associatedTabId) => {
      const closing = get().conversationAssociatedTabsByKey[originKey]?.find(
        (tab) => tab.id === associatedTabId
      )
      set((state) => {
        const existing = state.conversationAssociatedTabsByKey[originKey]
        if (!existing) {
          return state
        }
        const index = existing.findIndex((item) => item.id === associatedTabId)
        if (index === -1) {
          return state
        }
        const nextList = existing.filter((item) => item.id !== associatedTabId)
        const nextByKey = { ...state.conversationAssociatedTabsByKey }
        if (nextList.length > 0) {
          nextByKey[originKey] = nextList
        } else {
          delete nextByKey[originKey]
        }
        persistAssociatedTabs(nextByKey)
        const currentActive = state.activeAssociatedTabByConversation[originKey] ?? null
        let nextActive = currentActive
        if (currentActive === associatedTabId) {
          const adjacent = nextList[Math.min(index, nextList.length - 1)]
          nextActive = closing?.source === 'file' ? null : (adjacent?.id ?? null)
        }
        return {
          conversationAssociatedTabsByKey: nextByKey,
          activeAssociatedTabByConversation: {
            ...state.activeAssociatedTabByConversation,
            [originKey]: nextActive
          }
        }
      })
      // A doc tab's `tabId` names a shared doc, not an open file.
      if (closing?.source === 'file' && closing.kind !== 'document' && closing.tabId) {
        get().closeFile(closing.tabId, { captureRecentlyClosed: false })
      }
    },
    toggleConversationSidebarExpanded: (originKey, next) => {
      set((state) => {
        const nextExpanded = {
          ...state.conversationSidebarExpandedByKey,
          [originKey]: next ?? !state.conversationSidebarExpandedByKey[originKey]
        }
        persistSidebarExpanded(nextExpanded)
        return { conversationSidebarExpandedByKey: nextExpanded }
      })
    }
  }
}

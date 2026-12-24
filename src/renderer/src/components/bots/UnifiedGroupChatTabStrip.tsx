import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { getChatClientStore } from '../people/chat-client-store'
import {
  conversationOriginKey,
  type ConversationAssociatedTab,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import {
  buildAssociatedChatTabItems,
  buildConversationThreadTabItems,
  fromAssociatedTabStripId,
  fromThreadTabStripId,
  toAssociatedTabStripId,
  toThreadTabStripId
} from '../conversations/associated-chat-tab-items'
import { openAssociatedTabInWorkspace } from '../conversations/ConversationAssociatedTabPane'
import { ConversationNewTabMenuContent } from '../conversations/ConversationNewTabMenuContent'
import { DeleteThreadConfirmDialog } from '../conversations/message-actions/ConversationThreadDialogs'
import { useConversationTabStatuses } from '../conversations/use-conversation-tab-statuses'
import { useSidebarRoom } from '@/app-shell/chrome/sidebar-room'
import { ChatTabStrip } from '../tab-bar/strip/ChatTabStrip'
import { BotGroupMosaic, groupMosaicBots, groupMosaicPeople } from './BotGroupMosaic'
import { useUnifiedGroups } from './use-unified-groups'

const EMPTY_ASSOCIATED_TABS: readonly ConversationAssociatedTab[] = []
const EMPTY_THREADS: readonly ConversationThread[] = []
const EMPTY_CLOSED_THREADS: readonly string[] = []

export default function UnifiedGroupChatTabStrip(): React.JSX.Element | null {
  const t = useTranslate()
  const sidebarOpen = useSidebarRoom()
  const target = useAppStore((s) => s.activeGroupChat)
  const tabs = useAppStore((s) => s.groupChatTabs)
  const open = useAppStore((s) => s.openGroupChat)
  const close = useAppStore((s) => s.closeGroupChatTab)
  const selectAssociated = useAppStore((s) => s.selectConversationAssociatedTab)
  const renameAssociated = useAppStore((s) => s.renameConversationAssociatedTab)
  const closeAssociated = useAppStore((s) => s.closeConversationAssociatedTab)
  const selectThread = useAppStore((s) => s.selectConversationThread)
  const renameThread = useAppStore((s) => s.renameConversationThread)
  const deleteThread = useAppStore((s) => s.deleteConversationThread)
  const closeThreadTab = useAppStore((s) => s.closeConversationThreadTab)
  const [deletingThread, setDeletingThread] = useState<ConversationThread | null>(null)
  const tabColorsByKey = useAppStore((s) => s.conversationTabColorsByKey)
  const setConversationTabColor = useAppStore((s) => s.setConversationTabColor)
  const { accountId, groups } = useUnifiedGroups()
  const localBots = useBots()

  const originKey = target
    ? conversationOriginKey({
        kind: 'group',
        accountId: target.accountId,
        originId: target.conversationId
      })
    : ''
  const associatedTabs = useAppStore(
    (s) =>
      (originKey ? s.conversationAssociatedTabsByKey[originKey] : undefined) ??
      EMPTY_ASSOCIATED_TABS
  )
  const activeAssociatedTabId = useAppStore((s) =>
    originKey ? (s.activeAssociatedTabByConversation[originKey] ?? null) : null
  )
  const discussionThreads = useAppStore(
    (s) => (originKey ? s.conversationThreadsByKey[originKey] : undefined) ?? EMPTY_THREADS
  )
  const closedThreadIds = useAppStore(
    (s) =>
      (originKey ? s.closedConversationThreadTabsByKey[originKey] : undefined) ??
      EMPTY_CLOSED_THREADS
  )
  const activeThreadId = useAppStore((s) =>
    originKey ? (s.activeConversationThreadByKey[originKey] ?? null) : null
  )
  const statuses = useConversationTabStatuses(associatedTabs)

  if (!target || !accountId || accountId !== target.accountId || tabs?.accountId !== accountId) {
    return null
  }

  const groupTabs = groups.map((group) => ({
    id: group.id,
    name: group.title,
    icon: (
      <BotGroupMosaic
        members={groupMosaicBots(group.botMembers, localBots)}
        people={groupMosaicPeople(group.members)}
        imageUrl={group.groupAvatarAsset}
        className="size-3.5 shrink-0 p-px"
      />
    )
  }))
  const byId = new Map(groupTabs.map((item) => [item.id, item]))
  const openGroupTabs = tabs.conversationIds.flatMap((id) => {
    const entry = byId.get(id)
    return entry ? [entry] : []
  })
  const associatedItems = buildAssociatedChatTabItems(associatedTabs, localBots, statuses)
  const openThreads = discussionThreads.filter((entry) => !closedThreadIds.includes(entry.id))
  const threadItems = buildConversationThreadTabItems(openThreads)
  const tabColorKey = (id: string): string =>
    fromAssociatedTabStripId(id) || fromThreadTabStripId(id)
      ? `${originKey}:${id}`
      : `group:${accountId}:${id}`
  const combinedTabs = [...openGroupTabs, ...threadItems, ...associatedItems].map((item) => ({
    ...item,
    color: tabColorsByKey[tabColorKey(item.id)] ?? null
  }))
  const activeGroup = groups.find((entry) => entry.id === target.conversationId) ?? null
  const origin: ConversationOrigin = {
    kind: 'group',
    accountId,
    originId: target.conversationId,
    conversationId: target.conversationId
  }
  const selectedId =
    activeAssociatedTabId && associatedTabs.some((entry) => entry.id === activeAssociatedTabId)
      ? toAssociatedTabStripId(activeAssociatedTabId)
      : activeThreadId && openThreads.some((entry) => entry.id === activeThreadId)
        ? toThreadTabStripId(activeThreadId)
        : target.conversationId

  return (
    <>
      <ChatTabStrip
        flush={sidebarOpen}
        label={t('sidebar.groups.title', 'Groups')}
        tabs={combinedTabs}
        availableTabs={groupTabs}
        selected={selectedId}
        onSelect={(id) => {
          const assocId = fromAssociatedTabStripId(id)
          if (assocId) {
            selectAssociated(origin, assocId)
            return
          }
          const threadId = fromThreadTabStripId(id)
          if (threadId) {
            selectThread(origin, threadId)
            return
          }
          const entry = groups.find((item) => item.id === id)
          if (entry) {
            open({ accountId, conversationId: entry.id })
          }
        }}
        onPrefetch={(id) => {
          const entry = groups.find((item) => item.id === id)
          if (entry) {
            getChatClientStore().prefetchGroup(entry.id)
          }
        }}
        onClose={(id) => {
          const assocId = fromAssociatedTabStripId(id)
          if (assocId) {
            closeAssociated(originKey, assocId)
            return
          }
          const threadId = fromThreadTabStripId(id)
          if (threadId) {
            closeThreadTab(originKey, threadId)
            return
          }
          const entry = groups.find((item) => item.id === id)
          if (entry) {
            close({ accountId, conversationId: entry.id })
          }
        }}
        onRenameTab={(id, nextTitle) => {
          const assocId = fromAssociatedTabStripId(id)
          if (assocId) {
            renameAssociated(originKey, assocId, nextTitle)
            return
          }
          const threadId = fromThreadTabStripId(id)
          if (threadId) {
            renameThread(originKey, threadId, nextTitle)
          }
        }}
        onDeleteTab={(id) => {
          const threadId = fromThreadTabStripId(id)
          if (!threadId) {
            return
          }
          const entry = discussionThreads.find((item) => item.id === threadId) ?? null
          if (entry) {
            setDeletingThread(entry)
          }
        }}
        onSplitTab={(id) => {
          const assocId = fromAssociatedTabStripId(id)
          if (!assocId) {
            return
          }
          const entry = associatedTabs.find((item) => item.id === assocId)
          if (entry) {
            openAssociatedTabInWorkspace(entry)
          }
        }}
        onSetTabColor={(id, color) => setConversationTabColor(tabColorKey(id), color)}
        renderNewTabMenu={(closeMenu) => (
          <ConversationNewTabMenuContent
            origin={origin}
            conversationTitle={activeGroup?.title ?? t('sidebar.groups.title', 'Groups')}
            folderWorkspaceId={activeGroup?.folderWorkspaceId ?? null}
            openAssociatedTabs={associatedTabs}
            availableConversations={groupTabs}
            onSelectConversation={(conversationId) => {
              const entry = groups.find((item) => item.id === conversationId)
              if (entry) {
                open({ accountId, conversationId: entry.id })
              }
            }}
            onSelectAssociatedTab={(assocId) => selectAssociated(origin, assocId)}
            onCloseMenu={closeMenu}
          />
        )}
      />
      <DeleteThreadConfirmDialog
        open={deletingThread !== null}
        threadTitle={deletingThread?.title ?? ''}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setDeletingThread(null)
          }
        }}
        onConfirm={() => {
          if (deletingThread) {
            deleteThread(originKey, deletingThread.id)
          }
        }}
      />
    </>
  )
}

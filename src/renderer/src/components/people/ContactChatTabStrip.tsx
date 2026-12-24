import { useState } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import {
  conversationOriginKey,
  type ConversationAssociatedTab,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import { useTranslate } from '@/i18n/use-translate'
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
import { getChatClientStore } from './chat-client-store'
import { PersonAvatar } from './PersonAvatar'
import { contactDisplayName } from './people-view-model'
import { usePeople } from './use-people'

const EMPTY_ASSOCIATED_TABS: readonly ConversationAssociatedTab[] = []
const EMPTY_THREADS: readonly ConversationThread[] = []
const EMPTY_CLOSED_THREADS: readonly string[] = []

export default function ContactChatTabStrip(): React.JSX.Element | null {
  const t = useTranslate()
  const sidebarOpen = useSidebarRoom()
  const target = useAppStore((s) => s.activeContactChat)
  const tabs = useAppStore((s) => s.contactChatTabs)
  const open = useAppStore((s) => s.openContactChat)
  const close = useAppStore((s) => s.closeContactChatTab)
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
  const bots = useBots()
  const { snapshot } = usePeople()

  const originKey = target
    ? conversationOriginKey({
        kind: 'people',
        accountId: target.accountId,
        originId: target.personId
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

  if (
    !target ||
    snapshot.kind !== 'ready' ||
    snapshot.accountId !== target.accountId ||
    tabs?.accountId !== snapshot.accountId
  ) {
    return null
  }
  const { accountId } = snapshot
  const contacts = snapshot.contacts.map((contact) => {
    const label = contactDisplayName(contact)
    return {
      id: contact.id,
      name: label,
      icon: (
        <PersonAvatar
          face={contact.face}
          name={contact.name}
          className="size-3.5 shrink-0 text-3xs"
        />
      )
    }
  })
  const byId = new Map(contacts.map((contact) => [contact.id, contact]))
  const openContactTabs = tabs.personIds.flatMap((id) => {
    const contact = byId.get(id)
    return contact ? [contact] : []
  })
  const associatedItems = buildAssociatedChatTabItems(associatedTabs, bots, statuses)
  const openThreads = discussionThreads.filter((entry) => !closedThreadIds.includes(entry.id))
  const threadItems = buildConversationThreadTabItems(openThreads)
  const tabColorKey = (id: string): string =>
    fromAssociatedTabStripId(id) || fromThreadTabStripId(id)
      ? `${originKey}:${id}`
      : `people:${accountId}:${id}`
  const combinedTabs = [...openContactTabs, ...threadItems, ...associatedItems].map((item) => ({
    ...item,
    color: tabColorsByKey[tabColorKey(item.id)] ?? null
  }))
  const activeContact = byId.get(target.personId)
  const origin: ConversationOrigin = {
    kind: 'people',
    accountId,
    originId: target.personId
  }
  const selectedId =
    activeAssociatedTabId && associatedTabs.some((entry) => entry.id === activeAssociatedTabId)
      ? toAssociatedTabStripId(activeAssociatedTabId)
      : activeThreadId && openThreads.some((entry) => entry.id === activeThreadId)
        ? toThreadTabStripId(activeThreadId)
        : target.personId

  return (
    <>
      <ChatTabStrip
        flush={sidebarOpen}
        label={t('people.section.title', 'People')}
        tabs={combinedTabs}
        availableTabs={contacts}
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
          const contact = contacts.find((item) => item.id === id)
          if (contact) {
            open({ accountId, personId: contact.id })
          }
        }}
        onPrefetch={(id) => {
          const contact = contacts.find((item) => item.id === id)
          if (contact) {
            getChatClientStore().prefetchPeer(contact.id)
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
          const contact = contacts.find((item) => item.id === id)
          if (contact) {
            close({ accountId, personId: contact.id })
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
            conversationTitle={activeContact?.name ?? t('people.section.title', 'People')}
            openAssociatedTabs={associatedTabs}
            availableConversations={contacts}
            onSelectConversation={(personId) => {
              const contact = contacts.find((item) => item.id === personId)
              if (contact) {
                open({ accountId, personId: contact.id })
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

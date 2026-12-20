import { useEffect, useLayoutEffect, useRef } from 'react'
import { contactDisplayName } from './people-view-model'
import { ContactChat } from './ContactChat'
import {
  ConversationAssociatedTabPane,
  useActiveConversationAssociatedTab
} from '../conversations/ConversationAssociatedTabPane'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import { takePendingConversationPaneFlash } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { ConversationPageSkeleton } from '../conversations/ConversationPageSkeleton'
import { chatTabId, chatTabPanelId } from '../tab-bar/strip/ChatTabStrip'
import { PaneCard } from '../tab-group/panel/PaneCard'
import { tabGroupPaneFrameAttributes } from '../tab-group/panel/tab-group-frame'
import { usePeople } from './use-people'

export default function ContactChatPage(): React.JSX.Element | null {
  const target = useAppStore((s) => s.activeContactChat)
  const { snapshot } = usePeople()
  const accountMatches = snapshot.kind === 'ready' && snapshot.accountId === target?.accountId
  const person = accountMatches
    ? snapshot.contacts.find(({ id }) => id === target?.personId)
    : undefined
  const paneCardRef = useRef<HTMLDivElement | null>(null)
  const paneKey = target
    ? conversationOriginKey({
        kind: 'people',
        accountId: target.accountId,
        originId: target.personId
      })
    : null
  const activeAssociatedTab = useActiveConversationAssociatedTab(
    target ? { kind: 'people', accountId: target.accountId, originId: target.personId } : null
  )

  useLayoutEffect(() => {
    if (paneKey && person && !activeAssociatedTab && paneCardRef.current) {
      takePendingConversationPaneFlash(paneKey, paneCardRef.current)
    }
  })

  useEffect(() => {
    if (!person && snapshot.kind !== 'loading') {
      const state = useAppStore.getState()
      if (state.activeView === 'contact-chat' && state.activeContactChat === target) {
        if (target && accountMatches) {
          state.closeContactChatTab(target)
        } else {
          useAppStore.setState({ contactChatTabs: null })
          state.closeContactChat()
        }
      }
    }
  }, [accountMatches, person, snapshot.kind, target])

  if (!person || !target) {
    // Contacts come from the server; hold the pane until the first read instead of leaving it blank.
    return target && snapshot.kind === 'loading' ? <ConversationPageSkeleton /> : null
  }
  const activeFileTab = activeAssociatedTab?.source === 'file' ? activeAssociatedTab : null
  if (activeAssociatedTab && !activeFileTab) {
    return (
      <ConversationAssociatedTabPane
        tab={activeAssociatedTab}
        originTitle={contactDisplayName(person)}
      />
    )
  }
  const chatKey = JSON.stringify(['contact', target.accountId, target.personId])
  return (
    <>
      <PaneCard
        key={chatKey}
        className={activeFileTab ? 'invisible absolute inset-0' : undefined}
        inert={activeFileTab !== null}
        {...tabGroupPaneFrameAttributes(false)}
        cardRef={paneCardRef}
        data-conversation-pane-key={paneKey ?? undefined}
        role="tabpanel"
        aria-labelledby={chatTabId(person.id)}
        id={chatTabPanelId(person.id)}
      >
        <ContactChat
          key={chatKey}
          chatKey={chatKey}
          accountId={target.accountId}
          person={person}
          visible={!activeFileTab}
        />
      </PaneCard>
      {activeFileTab && (
        <ConversationAssociatedTabPane
          tab={activeFileTab}
          originTitle={contactDisplayName(person)}
        />
      )}
    </>
  )
}

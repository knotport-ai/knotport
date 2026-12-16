import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useDocumentDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import { takePendingConversationPaneFlash } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  ConversationAssociatedTabPane,
  useActiveConversationAssociatedTab
} from '../conversations/ConversationAssociatedTabPane'
import { ConversationSelectionBar } from '../conversations/message-actions/ConversationSelectionBar'
import { ConversationPageSkeleton } from '../conversations/ConversationPageSkeleton'
import {
  useContactChatComposerHandlers,
  useContactChatMessageFlow
} from './use-contact-chat-message-flow'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../native-chat/composer/editor/native-chat-composer-input'
import { openBotSession } from '../bots/bot-session-open'
import { PrivateCopilotHeaderToggle } from '../conversations/private-copilot/PrivateCopilotHeaderToggle'
import { PrivateCopilotTray } from '../conversations/private-copilot/PrivateCopilotTray'
import { usePrivateCopilotConversation } from '../conversations/private-copilot/private-copilot-client-store'
import { usePrivateCopilotTrayState } from '../conversations/private-copilot/use-private-copilot-tray-state'
import {
  useConversationTranscriptRef,
  useDirectChatSurfaceMenu
} from '../forward-message/use-conversation-message-context-menu'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../native-chat/NativeChatSurface'
import { NativeChatDock, NativeChatDockTranscript } from '../native-chat/pane/dock/NativeChatDock'
import { useNativeChatSurface } from '../native-chat/use-native-chat-surface'
import { chatTabId, chatTabPanelId } from '../tab-bar/strip/ChatTabStrip'
import { PaneCard } from '../tab-group/panel/PaneCard'
import { tabGroupPaneFrameAttributes } from '../tab-group/panel/tab-group-frame'
import { ContactChatTranscriptBody } from './ContactChatTranscriptScroll'
import { ContactChatComposer, ContactChatHeader } from './ContactChatHeader'
import { DirectChatBotMentionOverlays } from './DirectChatBotMentionBar'
import { ChatDevicePendingReviewNotice } from './PeopleDevicePendingReviewNotice'
import { SharedBotApprovalStack } from './SharedBotApprovalCard'
import { useConversationDelegations } from '../conversations/use-conversation-delegations'
import { contactDisplayName, type ContactView } from './people-view-model'
import { useDirectChatReconciledAgentRuns } from './ContactChatBotStatus'
import { useAnchoredLoadEarlier, useChatTranscriptAutoScroll } from './use-chat-transcript-scroll'
import { useChatComposerImages } from './composer/use-chat-composer-images'
import { contactChatStatusHint, useDirectChatDocuments } from './use-contact-chat-composer-handlers'
import { useDirectChat } from './use-direct-chat'
import { useDirectChatBotMentions } from './use-direct-chat-bot-mentions'
import { usePeople } from './use-people'
import { PrivateModeChatPane } from './private-mode/PrivateModeChatPane'
import { PrivateModeHeaderControl } from './private-mode/PrivateModeHeaderControl'
import { usePrivateModeChat } from './private-mode/use-private-mode-chat'

const drafts = new Map<string, string>()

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
  if (activeAssociatedTab) {
    return (
      <ConversationAssociatedTabPane
        tab={activeAssociatedTab}
        originTitle={contactDisplayName(person)}
      />
    )
  }
  const chatKey = JSON.stringify(['contact', target.accountId, target.personId])
  return (
    <PaneCard
      key={chatKey}
      {...tabGroupPaneFrameAttributes(false)}
      cardRef={paneCardRef}
      data-conversation-pane-key={paneKey ?? undefined}
      role="tabpanel"
      aria-labelledby={chatTabId(person.id)}
      id={chatTabPanelId(person.id)}
    >
      <ContactChat key={chatKey} chatKey={chatKey} accountId={target.accountId} person={person} />
    </PaneCard>
  )
}

function ContactChat({
  chatKey,
  accountId,
  person
}: {
  chatKey: string
  accountId: AccountId
  person: ContactView
}): React.JSX.Element {
  const t = useTranslate()
  const documentDark = useDocumentDarkTheme()
  const hintId = useId()
  const inputRef = useRef<NativeChatComposerInput>(null)
  const composerRef = useRef(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const prependAnchorRef = useRef<number | null>(null)

  const [hasDraftText, setHasDraftText] = useState(
    () => (drafts.get(chatKey)?.trim().length ?? 0) > 0
  )
  const privateMode = usePrivateModeChat(person.id)
  const chat = useDirectChat(accountId, person.id)
  const ownBots = useBots()
  const privateCopilot = usePrivateCopilotConversation(accountId, chat.conversation?.id)
  const copilotTray = usePrivateCopilotTrayState(privateCopilot)
  const delegations = useConversationDelegations(chat.conversation?.id)
  const personName = contactDisplayName(person)
  const {
    origin,
    activeThread,
    anchoredDiscussionsByMessageId,
    openDiscussionThread,
    visibleMessages,
    mentionHints,
    enrichSendMetadata,
    interactions
  } = useContactChatMessageFlow({
    accountId,
    person,
    personName,
    conversation: chat.conversation,
    messages: chat.messages,
    ownBots,
    scrollRef,
    inputRef,
    onDiscard: chat.discard
  })
  const activeRuns = useDirectChatReconciledAgentRuns({
    chatKey,
    conversation: chat.conversation,
    activeThreadId: activeThread?.id ?? null,
    allMessages: chat.messages,
    visibleMessages
  })
  const transcriptRef = useConversationTranscriptRef(visibleMessages)
  const peerUnavailable = chat.conversation !== null && !chat.conversation.peerActive
  const composerImages = useChatComposerImages({ disabled: peerUnavailable })
  const documents = useDirectChatDocuments(
    accountId,
    chat.conversation?.id,
    peerUnavailable || privateMode.enabled
  )
  const canSend = (hasDraftText || composerImages.images.length > 0) && !peerUnavailable
  const botMentions = useDirectChatBotMentions({
    chatKey,
    accountId,
    personName,
    conversation: chat.conversation,
    registeredLocalBotIds: chat.registeredLocalBotIds,
    accountHostedBots: chat.previewEnrollment?.inspection?.accountHostedBots,
    peerUnavailable,
    inputRef,
    drafts,
    setHasDraftText
  })

  const surfaceMenu = useDirectChatSurfaceMenu({
    accountId,
    personId: person.id,
    personName,
    peer: { id: person.id, face: person.face },
    conversationId: chat.conversation?.id ?? null,
    botMembers: chat.conversation?.botMembers,
    messages: visibleMessages,
    conversationMessageActions: interactions.menuActions
  })

  const surface = useNativeChatSurface({
    tabId: chatKey,
    sessionId: null,
    isVisible: true,
    isFocusedGroup: true,
    conversationShown: true,
    composerReady: !peerUnavailable,
    composerRef,
    transcriptRef,
    fileLinkContext: null,
    menu: surfaceMenu
  })
  const light = surface.appearance.colorScheme
    ? surface.appearance.colorScheme === 'light'
    : !documentDark

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useChatTranscriptAutoScroll({
    scrollRef,
    stickToBottomRef,
    prependAnchorRef,
    messages: visibleMessages,
    activeRuns,
    scrollOnInitial: true
  })

  const {
    editUnsentMessage,
    handleEditorChange,
    insertAtMention,
    submitDraft,
    sendVoiceMessage,
    handleKeyDownCapture
  } = useContactChatComposerHandlers({
    chatKey,
    drafts,
    inputRef,
    peerUnavailable,
    stickToBottomRef,
    setHasDraftText,
    botMentions,
    composerImages,
    documents,
    enrichSendMetadata,
    clearQuote: interactions.clearQuote,
    send: chat.send,
    discard: chat.discard
  })

  const handleLoadEarlier = useAnchoredLoadEarlier(scrollRef, prependAnchorRef, chat.loadEarlier)
  const insertPrivateDraftReply = useCallback(
    (replyText: string) => {
      const trimmed = replyText.trim()
      const input = inputRef.current
      if (!trimmed || !input) {
        return
      }
      const previous = input.value
      const next = previous.trim() ? `${previous.trimEnd()}\n${trimmed}` : trimmed
      writeNativeChatComposerText(input, next, next.length)
      handleEditorChange(input)
      input.focus()
      toast.success('Added draft reply to composer', {
        action: {
          label: 'Undo',
          onClick: () => {
            const current = inputRef.current
            if (current) {
              writeNativeChatComposerText(current, previous, previous.length)
              handleEditorChange(current)
            }
          }
        }
      })
    },
    [handleEditorChange]
  )
  const openDelegatedThread = useCallback(
    (botId: string, sessionId: string) => {
      const bot = ownBots.find((entry) => entry.id === botId)
      if (bot) {
        openBotSession(bot, sessionId)
      }
    },
    [ownBots]
  )
  const statusHint = contactChatStatusHint(t, peerUnavailable, chat.reachable)
  const floatingHeader = (
    <ContactChatHeader
      person={person}
      light={light}
      peerUnavailable={peerUnavailable}
      privateModeActive={privateMode.enabled}
      peerPrivateActive={privateMode.peerPrivateActive}
      onSwitchToPrivate={privateMode.switchToPrivate}
      privateCopilotControl={
        !privateMode.enabled && !peerUnavailable && chat.conversation ? (
          <PrivateCopilotHeaderToggle
            enabled={privateCopilot?.config.enabled ?? false}
            paused={privateCopilot?.config.paused ?? false}
            pendingCount={copilotTray.pendingCount}
            open={copilotTray.isOpen}
            onToggle={copilotTray.toggleFromHeader}
          />
        ) : null
      }
      privateModeControl={<PrivateModeHeaderControl {...privateMode.headerProps} />}
    />
  )

  return (
    <NativeChatSurface
      surface={surface}
      working={false}
      className="relative [container:native-chat-pane/size]"
      data-contact-chat={person.id}
    >
      {privateMode.enabled ? (
        <PrivateModeChatPane
          key={JSON.stringify([accountId, person.id])}
          person={person}
          accountId={accountId}
          conversation={chat.conversation}
          floatingHeader={floatingHeader}
          {...privateMode.paneProps}
        />
      ) : (
        <>
          <NativeChatDockTranscript>
            <ContactChatTranscriptBody
              origin={origin}
              activeThread={activeThread}
              pinnedMessages={interactions.pinnedMessages}
              reachable={chat.reachable}
              error={chat.error}
              loadingInitial={chat.loadingInitial}
              scrollRef={scrollRef}
              stickToBottomRef={stickToBottomRef}
              hasMore={chat.hasMore}
              loadingEarlier={chat.loadingEarlier}
              messages={visibleMessages}
              activeRuns={activeRuns}
              conversation={chat.conversation}
              ownBots={ownBots}
              accountId={accountId}
              person={person}
              delegations={delegations}
              mentionHints={mentionHints}
              highlightedMessageId={interactions.highlightedMessageId}
              anchoredDiscussionsByMessageId={
                activeThread ? undefined : anchoredDiscussionsByMessageId
              }
              selectionMode={interactions.selectionMode}
              selectedIds={interactions.selectedIds}
              floatingHeader={floatingHeader}
              findBar={<NativeChatSurfaceFindBar surface={surface} isVisible />}
              onToggleSelect={interactions.toggleSelectMessage}
              onJumpToMessage={interactions.jumpToMessage}
              onOpenDiscussionThread={openDiscussionThread}
              onUnpin={interactions.unpin}
              onLoadEarlier={handleLoadEarlier}
              onRetry={chat.retry}
              onEdit={editUnsentMessage}
              onDiscard={chat.discard}
              onReply={(msg) => interactions.startQuote(msg.clientId)}
            />
          </NativeChatDockTranscript>
          <NativeChatDock keepFloatingTerminalTriggerClear>
            {interactions.selectionMode ? (
              <ConversationSelectionBar
                selectedCount={interactions.selectedIds.size}
                onCopy={interactions.copySelected}
                onForward={interactions.forwardSelected}
                onDelete={interactions.deleteSelected}
                onCancel={interactions.cancelSelectMode}
              />
            ) : (
              <ContactChatComposer
                inputRef={inputRef}
                fileInputRef={composerImages.fileInputRef}
                initialValue={drafts.get(chatKey) ?? ''}
                accountId={accountId}
                person={person}
                peerUnavailable={peerUnavailable}
                canSend={canSend}
                documents={documents}
                statusHint={statusHint}
                hintId={hintId}
                quotedMessage={interactions.quotedMessage}
                mentionHints={mentionHints}
                imageAttachments={composerImages.images}
                attachmentNotice={composerImages.notice}
                isDraggingImages={composerImages.isDraggingImages}
                aboveComposer={
                  <>
                    <ChatDevicePendingReviewNotice />
                    <SharedBotApprovalStack
                      conversationId={chat.conversation?.id ?? null}
                      bots={ownBots}
                    />
                    <DirectChatBotMentionOverlays
                      personName={person.name}
                      firstBringBot={botMentions.firstBringBot}
                      bringingBot={false}
                      invitesOnSend
                      mentionOpen={Boolean(botMentions.mentionTrigger)}
                      matchingBots={botMentions.matchingBots}
                      query={botMentions.mentionTrigger?.query}
                      directoryStatus={chat}
                      mentionIndex={botMentions.mentionIndex}
                      onHoverIndex={botMentions.setMentionIndex}
                      onPickBot={botMentions.pickBot}
                      onChoosePermission={botMentions.handlePermissionChoice}
                      onDismissPermission={botMentions.dismissFirstBring}
                    />
                  </>
                }
                onClearReply={interactions.clearQuote}
                onSelect={botMentions.syncTrigger}
                onChange={handleEditorChange}
                onKeyDownCapture={handleKeyDownCapture}
                onPasteCapture={composerImages.handlePasteCapture}
                onDragOver={composerImages.handleDragOver}
                onDragLeave={composerImages.handleDragLeave}
                onDrop={composerImages.handleDrop}
                onOpenImagePicker={composerImages.openImagePicker}
                onFileInputChange={composerImages.handleFileInputChange}
                onRemoveImage={composerImages.removeImage}
                onSubmit={submitDraft}
                onSendVoice={sendVoiceMessage}
                onMention={insertAtMention}
              />
            )}
          </NativeChatDock>
          {!privateMode.enabled && chat.conversation && !peerUnavailable ? (
            <PrivateCopilotTray
              accountId={accountId}
              conversationId={chat.conversation.id}
              snapshot={privateCopilot}
              localBots={ownBots}
              open={copilotTray.isOpen}
              onCollapse={copilotTray.collapse}
              onEnabled={copilotTray.open}
              onClose={copilotTray.resetAfterDisable}
              onJumpToMessage={interactions.jumpToMessage}
              onDraftReply={insertPrivateDraftReply}
              onOpenDelegatedThread={openDelegatedThread}
            />
          ) : null}
          {interactions.dialogs}
        </>
      )}
    </NativeChatSurface>
  )
}

import { MessageEditProvider } from '../people/message-edit'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ConversationModelFindContext } from '@/lib/list-interaction/chat-transcript-window'
import { useDocumentDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import type { AccountId } from '../../../../shared/conversations/people'
import { ConversationSelectionBar } from '../conversations/message-actions/ConversationSelectionBar'
import {
  useContactChatComposerHandlers,
  useContactChatMessageFlow
} from './use-contact-chat-message-flow'
import type { NativeChatComposerInput } from '../native-chat/composer/editor/native-chat-composer-input'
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
import { ContactChatTranscriptBody } from './ContactChatTranscriptScroll'
import { useProvideComposerBotMention } from '../conversations/composer-bot-mention'
import { useConversationMessageTarget } from '../conversations/conversation-open-target'
import { ContactChatComposer, ContactChatHeader } from './ContactChatHeader'
import { DirectChatBotMentionOverlays } from './DirectChatBotMentionBar'
import { ChatDevicePendingReviewNotice } from './PeopleDevicePendingReviewNotice'
import { SharedBotApprovalStack } from './SharedBotApprovalCard'
import { useConversationDelegations } from '../conversations/use-conversation-delegations'
import { contactDisplayName, type ContactView } from './people-view-model'
import { useDirectChatReconciledAgentRuns } from './ContactChatBotStatus'
import { useAnchoredLoadEarlier, useConversationPrependAnchor } from './use-chat-transcript-scroll'
import { ChatPaneFileDropOverlay } from '../conversations/files/ChatPaneFileDropOverlay'
import {
  contactChatStatusHint,
  useDirectChatAttachments
} from './use-contact-chat-composer-handlers'
import { useDirectChat } from './use-direct-chat'
import { useDirectChatBotMentions } from './use-direct-chat-bot-mentions'
import { PrivateModeChatPane } from './private-mode/PrivateModeChatPane'
import { PrivateModeHeaderControl } from './private-mode/PrivateModeHeaderControl'
import { usePrivateModeChat } from './private-mode/use-private-mode-chat'
import { createBoundedDraftsMap } from './contact-chat-drafts-lru'
import { ConversationReturnToEndTrim } from './ConversationReturnToEndTrim'
import {
  useConversationTranscriptBridge,
  useInsertPrivateDraftReply
} from './use-conversation-transcript-bridge'

const drafts = createBoundedDraftsMap()

type RevealMessageFn = (
  messageId: string,
  options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }
) => void

type ContactChatProps = {
  chatKey: string
  accountId: AccountId
  person: ContactView
  visible?: boolean
}

export function ContactChat(props: ContactChatProps): React.JSX.Element {
  const { chatKey, accountId, person, visible = true } = props
  const t = useTranslate()
  const documentDark = useDocumentDarkTheme()
  const hintId = useId()
  const inputRef = useRef<NativeChatComposerInput>(null)
  const composerRef = useRef(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const prependAnchorRef = useRef<number | null>(null)
  const revealRef = useRef<RevealMessageFn>(() => {})
  const revealMessage = useCallback<RevealMessageFn>(
    (messageId, options) => revealRef.current(messageId, options),
    []
  )

  const [hasDraftText, setHasDraftText] = useState(
    () => (drafts.get(chatKey)?.trim().length ?? 0) > 0
  )
  const privateMode = usePrivateModeChat(person.id)
  const chat = useDirectChat(accountId, person.id, visible && !privateMode.enabled)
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
    conversation: chat.conversation,
    messages: chat.messages,
    ownBots,
    scrollRef,
    onRevealMessage: revealMessage,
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
  const botMentions = useDirectChatBotMentions({
    chatKey,
    accountId,
    personName,
    conversation: chat.conversation,
    registeredLocalBotIds: chat.registeredLocalBotIds,
    accountHostedBots: chat.previewEnrollment?.inspection?.accountHostedBots,
    botDirectoryOff: chat.botDirectoryOff,
    peerUnavailable,
    inputRef,
    drafts,
    setHasDraftText
  })
  useProvideComposerBotMention(chat.conversation?.id, botMentions.mentionBot, chat.send)

  const surfaceMenu = useDirectChatSurfaceMenu({
    accountId,
    person,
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
  const { composerImages, documents, fileIntake, canSend } = useDirectChatAttachments({
    accountId,
    conversationId: chat.conversation?.id,
    peerUnavailable,
    privateModeEnabled: privateMode.enabled,
    selectionMode: interactions.selectionMode,
    hasDraftText,
    paneRootRef: surface.rootRef,
    inputRef
  })

  useEffect(() => {
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [])

  const bridge = useConversationTranscriptBridge(visibleMessages)
  useEffect(() => {
    revealRef.current = bridge.revealMessage
  }, [bridge.revealMessage])
  useConversationMessageTarget(chat.conversation?.id, visibleMessages, interactions.jumpToMessage)

  useConversationPrependAnchor(
    scrollRef,
    prependAnchorRef,
    visibleMessages,
    bridge.transcriptControlRef.current?.isVirtualized() ?? false,
    chat.loadingEarlier
  )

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
    followLatest: bridge.followLatest,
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
  const insertPrivateDraftReply = useInsertPrivateDraftReply(inputRef, handleEditorChange)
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
  const showCopilot = !privateMode.enabled && !peerUnavailable && chat.conversation
  const floatingHeader = (
    <ContactChatHeader
      person={person}
      light={light}
      peerUnavailable={peerUnavailable}
      privateModeActive={privateMode.enabled}
      peerPrivateActive={privateMode.peerPrivateActive}
      onSwitchToPrivate={privateMode.switchToPrivate}
      privateCopilotControl={
        showCopilot ? (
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
    <MessageEditProvider
      key={JSON.stringify([accountId, chatKey, activeThread?.id])}
      messages={visibleMessages}
      account={accountId}
      input={inputRef}
      disabled={peerUnavailable || privateMode.enabled || interactions.selectionMode}
    >
      <ConversationReturnToEndTrim
        hasOlderLoaded={Boolean(chat.hasOlderLoaded)}
        stickToBottomStore={bridge.stickToBottomStore}
        findOpen={surface.find.isOpen}
        selectionMode={interactions.selectionMode}
        onTrim={chat.trimOlderHistory}
      />
      <ConversationModelFindContext.Provider value={bridge.modelFind}>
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
            <div className="relative flex min-h-0 flex-1 flex-col" {...fileIntake.paneDropProps}>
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
                  followLatestRef={bridge.followLatestRef}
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
                  activeFindMessageId={bridge.activeFindMessageId}
                  quotedMessageId={interactions.quotedMessage?.messageId ?? null}
                  anchoredDiscussionsByMessageId={
                    activeThread ? undefined : anchoredDiscussionsByMessageId
                  }
                  selectionMode={interactions.selectionMode}
                  selectedIds={interactions.selectedIds}
                  floatingHeader={floatingHeader}
                  findBar={<NativeChatSurfaceFindBar surface={surface} isVisible />}
                  transcriptControlRef={bridge.transcriptControlRef}
                  onHighlightMessage={interactions.highlightMessage}
                  onStickToBottomChange={bridge.setStickToBottom}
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
                  <ConversationSelectionBar {...interactions.selectionBar} />
                ) : null}
                <div className={interactions.selectionMode ? 'hidden' : 'contents'}>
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
                    attachmentNotice={fileIntake.notice}
                    isDraggingImages={false}
                    aboveComposer={
                      <>
                        <ChatDevicePendingReviewNotice />
                        <SharedBotApprovalStack
                          conversationId={chat.conversation?.id ?? null}
                          bots={ownBots}
                        />
                      </>
                    }
                    composerPopover={
                      <DirectChatBotMentionOverlays
                        personName={person.name}
                        firstBringBot={botMentions.firstBringBot}
                        bringingBot={false}
                        invitesOnSend
                        mentionOpen={botMentions.mentionOpen}
                        matchingBots={botMentions.matchingBots}
                        query={botMentions.mentionTrigger?.query}
                        directoryStatus={chat}
                        mentionIndex={botMentions.mentionIndex}
                        onHoverIndex={botMentions.setMentionIndex}
                        onPickBot={botMentions.pickBot}
                        onChoosePermission={botMentions.handlePermissionChoice}
                        onDismissPermission={botMentions.dismissFirstBring}
                      />
                    }
                    onClearReply={interactions.clearQuote}
                    onSelect={botMentions.syncTrigger}
                    onChange={handleEditorChange}
                    onKeyDownCapture={handleKeyDownCapture}
                    onPasteCapture={fileIntake.handlePasteCapture}
                    onOpenImagePicker={composerImages.openImagePicker}
                    onFileInputChange={composerImages.handleFileInputChange}
                    onRemoveImage={composerImages.removeImage}
                    onSubmit={submitDraft}
                    onSendVoice={sendVoiceMessage}
                    onMention={insertAtMention}
                  />
                </div>
              </NativeChatDock>
              {showCopilot ? (
                <PrivateCopilotTray
                  accountId={accountId}
                  conversationId={showCopilot.id}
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
              {fileIntake.isDragActive ? <ChatPaneFileDropOverlay /> : null}
            </div>
          )}
        </NativeChatSurface>
      </ConversationModelFindContext.Provider>
    </MessageEditProvider>
  )
}

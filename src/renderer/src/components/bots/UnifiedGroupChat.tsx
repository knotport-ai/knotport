// Unified group chat room surface: compact top-right member header, configurable-width transcript
// with Today/date dividers, human & bot message rows, system event lines,
// pixel-aligned live working/offline status, and invitation-aware `@` composer.
import { MessageEditProvider } from '../people/message-edit'
import { useCallback, useEffect, useRef } from 'react'
import { ConversationModelFindContext } from '@/lib/list-interaction/chat-transcript-window'
import { useUnifiedGroupDraft } from './use-unified-group-draft'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { EndedAgentRunView } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { ConversationPinnedBar } from '../conversations/message-actions/ConversationPinnedBar'
import { ConversationSelectionBar } from '../conversations/message-actions/ConversationSelectionBar'
import { ThreadAnchorContextQuote } from '../conversations/message-actions/ThreadAnchorContextQuote'
import { useUnifiedGroupContextMenu } from '../forward-message/use-conversation-message-context-menu'
import {
  useThreadScopedRuns,
  useUnifiedGroupMessageFlow,
  type UnifiedGroupChatViewProps
} from './use-unified-group-message-flow'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { useNativeChatFontSize } from '../native-chat/appearance/use-native-chat-font-size'
import { useNativeChatStoreAppearanceStyle } from '../native-chat/appearance/use-native-chat-store-appearance-style'
import { TimelineLinkProvider } from '../native-chat/viewport/timeline/TimelineLinkProvider'
import { NativeChatFindBar } from '../native-chat/viewport/find/NativeChatFindBar'
import { ChatDevicePendingReviewNotice } from '../people/PeopleDevicePendingReviewNotice'
import { ConversationReturnToEndTrim } from '../people/ConversationReturnToEndTrim'
import {
  useConversationTranscriptBridge,
  useUnifiedGroupFind
} from '../people/use-conversation-transcript-bridge'
import { SharedBotApprovalStack } from '../people/SharedBotApprovalCard'
import { useOpenBotThread } from './use-open-bot-thread'
import { PrivateCopilotHeaderToggle } from '../conversations/private-copilot/PrivateCopilotHeaderToggle'
import { PrivateCopilotTray } from '../conversations/private-copilot/PrivateCopilotTray'
import { usePrivateCopilotConversation } from '../conversations/private-copilot/private-copilot-client-store'
import { usePrivateCopilotTrayState } from '../conversations/private-copilot/use-private-copilot-tray-state'
import { ChatPaneFileDropOverlay } from '../conversations/files/ChatPaneFileDropOverlay'
import { useChatComposerFileIntake } from '../conversations/files/use-chat-composer-file-intake'
import { GroupMentionInviteDialog } from './GroupMentionInviteDialog'
import { GroupBotAvailability } from './GroupBotAvailability'
import { NativeChatDock, NativeChatDockTranscript } from '../native-chat/pane/dock/NativeChatDock'
import { useProvideComposerBotMention } from '../conversations/composer-bot-mention'
import { useConversationMessageTarget } from '../conversations/conversation-open-target'
import { UnifiedGroupComposer } from './UnifiedGroupComposer'
import {
  UnifiedGroupClosedFooter,
  UnifiedGroupEventLine,
  UnifiedGroupHeader,
  type UnifiedGroupAgentRunView
} from './UnifiedGroupChatParts'
import { UnifiedGroupTranscript } from './UnifiedGroupTranscript'

export { UnifiedGroupEventLine, type UnifiedGroupAgentRunView }

const NO_ACTIVE_RUNS: readonly UnifiedGroupAgentRunView[] = []
const NO_ENDED_RUNS: readonly EndedAgentRunView[] = []
const NO_DELEGATIONS: readonly DelegationView[] = []

export function UnifiedGroupChatView({
  group,
  accountId,
  messages,
  localBots,
  activeRuns = NO_ACTIVE_RUNS,
  endedRuns = NO_ENDED_RUNS,
  delegations = NO_DELEGATIONS,
  onSend,
  onRetry,
  onDiscard,
  onManageMembers,
  initialDraft = '',
  onDraftChange,
  nowMs,
  hasMore = false,
  loadingInitial = false,
  loadError = null,
  onRetryLoad,
  loadingEarlier = false,
  onLoadEarlier,
  hasOlderLoaded = false,
  onTrimOlderHistory,
  privateCopilotOverride,
  privateCopilotInitialOpen = false,
  privateCopilotInitialShowAll = false,
  privateCopilotActions
}: UnifiedGroupChatViewProps): React.JSX.Element {
  const appearanceStyle = useNativeChatStoreAppearanceStyle()
  const rootRef = useRef<HTMLDivElement>(null)
  useNativeChatFontSize(true, rootRef)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const revealRef = useRef<
    (
      messageId: string,
      options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }
    ) => void
  >(() => {})
  const revealMessage = useCallback(
    (messageId: string, options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }) =>
      revealRef.current(messageId, options),
    []
  )
  const find = useUnifiedGroupFind(group.id, rootRef, inputRef)
  const activePeople = group.members.filter((m) => m.membershipState === 'active')
  const activeBots = group.botMembers.filter((b) => b.membershipState === 'active')
  const isClosed = group.closedAt !== null
  const {
    origin,
    activeThread,
    anchoredDiscussionsByMessageId,
    openDiscussionThread,
    visibleMessages,
    interactions,
    handleCreateThread
  } = useUnifiedGroupMessageFlow({
    group,
    accountId,
    messages,
    localBots,
    isClosed,
    rootRef,
    onRevealMessage: revealMessage,
    inputRef,
    onDiscard
  })
  const bridge = useConversationTranscriptBridge(visibleMessages)
  useEffect(() => {
    revealRef.current = bridge.revealMessage
  }, [bridge.revealMessage])
  useConversationMessageTarget(group.id, visibleMessages, interactions.jumpToMessage)

  const activeThreadId = activeThread?.id ?? null
  const liveRuns = useThreadScopedRuns(activeRuns, activeThreadId, messages)
  const finishedRuns = useThreadScopedRuns(endedRuns, activeThreadId, messages)

  const contextMenu = useUnifiedGroupContextMenu({
    rootRef,
    inputRef,
    messages: visibleMessages,
    conversationMessageActions: interactions.menuActions,
    forwardContext: {
      sourceLabel: group.title,
      preferredWorktreeId: group.folderWorkspaceId
        ? folderWorkspaceKey(group.folderWorkspaceId)
        : null,
      conversationOrigin: origin,
      conversationBotIds: activeBots.map((bot) => bot.botId),
      conversationBotNames: activeBots.map((bot) => bot.displayName)
    }
  })
  const privateCopilot = usePrivateCopilotConversation(accountId, group.id, privateCopilotOverride)
  const copilotTray = usePrivateCopilotTrayState(privateCopilot, privateCopilotInitialOpen)
  const openDelegatedThread = useOpenBotThread(localBots)
  const {
    draft,
    setCaret,
    composerImages,
    documents,
    canSend,
    mentionHints,
    invitation,
    setInvitation,
    directory,
    mentionTrigger,
    mentionCandidates,
    activeMentionIndex,
    setMentionIndex,
    handleDraftChange,
    pickMention,
    insertAtMention,
    mentionBot,
    editUnsentMessage,
    submitDraft,
    sendVoiceMessage,
    handleComposerKeyDown,
    insertPrivateDraftReply,
    slashPopover
  } = useUnifiedGroupDraft({
    initialDraft,
    onDraftChange,
    inputRef,
    group,
    accountId,
    localBots,
    isClosed,
    activeThread,
    interactions,
    messages: visibleMessages,
    onManageMembers,
    onDiscard,
    onSend: (...args) => {
      bridge.followLatest()
      onSend(...args)
    }
  })
  useProvideComposerBotMention(group.id, isClosed ? null : mentionBot, onSend)
  const focusComposerInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])
  const fileIntake = useChatComposerFileIntake({
    disabled: isClosed || interactions.selectionMode,
    paneRootRef: rootRef,
    composerImages,
    documents,
    focusInput: focusComposerInput
  })

  return (
    <MessageEditProvider
      key={JSON.stringify([accountId, group.id, activeThread?.id])}
      messages={visibleMessages}
      account={accountId}
      input={inputRef}
      disabled={isClosed || interactions.selectionMode}
    >
      <ConversationReturnToEndTrim
        hasOlderLoaded={hasOlderLoaded}
        stickToBottomStore={bridge.stickToBottomStore}
        findOpen={find.isOpen}
        selectionMode={interactions.selectionMode}
        onTrim={onTrimOlderHistory}
      />
      <ConversationModelFindContext.Provider value={bridge.modelFind}>
        <TimelineLinkProvider find={find} chatKey={group.id}>
          <div
            ref={rootRef}
            data-native-chat-root="true"
            tabIndex={-1}
            style={appearanceStyle}
            data-native-chat-scheme={appearanceStyle.colorScheme}
            onKeyDownCapture={find.onKeyDownCapture}
            onContextMenuCapture={contextMenu.onContextMenuCapture}
            onPointerDownCapture={contextMenu.onPointerDownCapture}
            {...fileIntake.paneDropProps}
            className={cn(
              NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
              'relative flex h-full min-h-0 flex-col text-chat-foreground focus:outline-none'
            )}
          >
            <ConversationPinnedBar
              pinnedMessages={interactions.pinnedMessages}
              onJumpToMessage={interactions.jumpToMessage}
              onUnpin={interactions.unpin}
            />

            <NativeChatDockTranscript>
              <UnifiedGroupHeader
                activePeopleCount={activePeople.length}
                activeBotsCount={activeBots.length}
                isClosed={isClosed}
                privateCopilotControl={
                  !isClosed ? (
                    <PrivateCopilotHeaderToggle
                      enabled={privateCopilot?.config.enabled ?? false}
                      paused={privateCopilot?.config.paused ?? false}
                      pendingCount={copilotTray.pendingCount}
                      open={copilotTray.isOpen}
                      onToggle={copilotTray.toggleFromHeader}
                    />
                  ) : null
                }
                onCreateThread={handleCreateThread}
                onManageMembers={onManageMembers}
              />

              <UnifiedGroupTranscript
                group={group}
                accountId={accountId}
                messages={visibleMessages}
                localBots={localBots}
                activeRuns={liveRuns}
                endedRuns={finishedRuns}
                reconcileKey={activeThread ? `${group.id}:thread:${activeThread.id}` : group.id}
                delegations={activeThread ? NO_DELEGATIONS : delegations}
                nowMs={nowMs}
                hasMore={activeThread ? false : hasMore}
                loadingInitial={activeThread ? false : loadingInitial}
                loadError={activeThread ? null : loadError}
                onRetryLoad={activeThread ? undefined : onRetryLoad}
                loadingEarlier={loadingEarlier}
                onLoadEarlier={onLoadEarlier}
                highlightedMessageId={interactions.highlightedMessageId}
                activeFindMessageId={bridge.activeFindMessageId}
                quotedMessageId={interactions.quotedMessage?.messageId ?? null}
                findBar={find.isOpen ? <NativeChatFindBar find={find} isVisible /> : null}
                transcriptControlRef={bridge.transcriptControlRef}
                followLatestRef={bridge.followLatestRef}
                onHighlightMessage={interactions.highlightMessage}
                onStickToBottomChange={bridge.setStickToBottom}
                anchoredDiscussionsByMessageId={
                  activeThread ? undefined : anchoredDiscussionsByMessageId
                }
                topContext={
                  activeThread ? (
                    <ThreadAnchorContextQuote
                      thread={activeThread}
                      onJumpToAnchor={(anchorId) => {
                        useAppStore.getState().selectConversationThread(origin, null)
                        requestAnimationFrame(() => interactions.jumpToMessage(anchorId))
                      }}
                    />
                  ) : null
                }
                selectionMode={interactions.selectionMode}
                selectedIds={interactions.selectedIds}
                onToggleSelect={interactions.toggleSelectMessage}
                onJumpToMessage={interactions.jumpToMessage}
                onOpenDiscussionThread={openDiscussionThread}
                onRetry={onRetry}
                onEdit={editUnsentMessage}
                onDiscard={onDiscard}
                onReply={(msg) => interactions.startQuote(msg.clientId)}
              />
            </NativeChatDockTranscript>

            <NativeChatDock keepFloatingTerminalTriggerClear>
              {interactions.selectionMode ? (
                <ConversationSelectionBar {...interactions.selectionBar} />
              ) : null}
              <div className={interactions.selectionMode ? 'hidden' : 'contents'}>
                {isClosed ? (
                  <UnifiedGroupClosedFooter group={group} />
                ) : (
                  <UnifiedGroupComposer
                    group={group}
                    localBots={localBots}
                    inputRef={inputRef}
                    fileInputRef={composerImages.fileInputRef}
                    draft={draft}
                    isClosed={isClosed}
                    canSend={canSend}
                    mentionHints={mentionHints}
                    mentionOpen={Boolean(mentionTrigger)}
                    mentionStatus={
                      directory ? (
                        <GroupBotAvailability
                          directory={directory}
                          accountId={accountId}
                          bots={localBots}
                          empty={mentionCandidates.length === 0}
                        />
                      ) : null
                    }
                    mentionCandidates={mentionCandidates}
                    activeMentionIndex={activeMentionIndex}
                    quotedMessage={interactions.quotedMessage}
                    images={composerImages.images}
                    documents={documents}
                    imageNotice={fileIntake.notice}
                    isDraggingImages={false}
                    aboveComposer={
                      <>
                        <ChatDevicePendingReviewNotice />
                        <SharedBotApprovalStack conversationId={group.id} bots={localBots} />
                      </>
                    }
                    slashPopover={slashPopover}
                    onClearQuote={interactions.clearQuote}
                    onHoverMentionIndex={setMentionIndex}
                    onPickMention={pickMention}
                    onDraftChange={handleDraftChange}
                    onCaretChange={setCaret}
                    onKeyDown={handleComposerKeyDown}
                    onPasteCapture={fileIntake.handlePasteCapture}
                    onOpenFilePicker={composerImages.openFilePicker}
                    onFileInputChange={fileIntake.handleFileInputChange}
                    onRemoveImage={composerImages.removeImage}
                    onInsertAtMention={insertAtMention}
                    onSendVoice={sendVoiceMessage}
                    onSubmit={submitDraft}
                  />
                )}
              </div>
            </NativeChatDock>
            {!isClosed ? (
              <PrivateCopilotTray
                accountId={accountId}
                conversationId={group.id}
                snapshot={privateCopilot}
                localBots={localBots}
                open={copilotTray.isOpen}
                initialShowAll={privateCopilotInitialShowAll}
                onCollapse={copilotTray.collapse}
                onEnabled={copilotTray.open}
                onClose={copilotTray.resetAfterDisable}
                onJumpToMessage={interactions.jumpToMessage}
                onDraftReply={insertPrivateDraftReply}
                onOpenDelegatedThread={openDelegatedThread}
                actions={privateCopilotActions}
              />
            ) : null}
            {invitation && !isClosed && mentionTrigger ? (
              <GroupMentionInviteDialog
                group={group}
                accountId={accountId}
                candidate={invitation}
                eligible={mentionCandidates.some((item) => item.key === invitation.key)}
                onDismiss={() => setInvitation(null)}
                onConfirmed={pickMention}
              />
            ) : null}
            {contextMenu.menu}
            {interactions.dialogs}
            {fileIntake.isDragActive ? <ChatPaneFileDropOverlay /> : null}
          </div>
        </TimelineLinkProvider>
      </ConversationModelFindContext.Provider>
    </MessageEditProvider>
  )
}

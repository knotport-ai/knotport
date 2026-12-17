// Unified group chat room surface: compact top-right member header, configurable-width transcript
// with Today/date dividers, human & bot message rows, system event lines,
// pixel-aligned live working/offline status, and invitation-aware `@` composer.
import { useCallback, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { PrivateCopilotConversationSnapshot } from '../../../../shared/conversations/private-copilot'
import {
  attachVoiceToMetadata,
  buildMessageAttachmentsMetadata,
  type ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import type {
  ClientMessageId,
  EndedAgentRunView,
  GroupConversationView,
  MessageMentionView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { ConversationPinnedBar } from '../conversations/message-actions/ConversationPinnedBar'
import { ConversationSelectionBar } from '../conversations/message-actions/ConversationSelectionBar'
import { ThreadAnchorContextQuote } from '../conversations/message-actions/ThreadAnchorContextQuote'
import {
  buildQuotedMessageMetadata,
  buildThreadMessageMetadata
} from '../conversations/message-actions/message-quote-model'
import { useUnifiedGroupContextMenu } from '../forward-message/use-conversation-message-context-menu'
import {
  useEditGroupUnsentMessage,
  useThreadScopedRuns,
  useUnifiedGroupMessageFlow
} from './use-unified-group-message-flow'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { useNativeChatFontSize } from '../native-chat/appearance/use-native-chat-font-size'
import { useNativeChatStoreAppearanceStyle } from '../native-chat/appearance/use-native-chat-store-appearance-style'
import { useChatComposerImages } from '../people/composer/use-chat-composer-images'
import { useChatDocuments } from '../conversations/files/use-chat-documents'
import { appendChatDocuments } from '../../../../shared/conversations/chat-document-attachments'
import { ChatDevicePendingReviewNotice } from '../people/PeopleDevicePendingReviewNotice'
import { SharedBotApprovalStack } from '../people/SharedBotApprovalCard'
import { openBotSession } from './bot-session-open'
import { PrivateCopilotHeaderToggle } from '../conversations/private-copilot/PrivateCopilotHeaderToggle'
import {
  PrivateCopilotTray,
  type PrivateCopilotTrayActionOverrides
} from '../conversations/private-copilot/PrivateCopilotTray'
import { usePrivateCopilotConversation } from '../conversations/private-copilot/private-copilot-client-store'
import { usePrivateCopilotTrayState } from '../conversations/private-copilot/use-private-copilot-tray-state'
import { GroupMentionInviteDialog } from './GroupMentionInviteDialog'
import { GroupBotAvailability } from './GroupBotAvailability'
import { UnifiedGroupComposer } from './UnifiedGroupComposer'
import { buildGroupMentionHints } from './unified-group-mentions'
import { useUnifiedGroupMentions } from './use-unified-group-mentions'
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
  privateCopilotOverride,
  privateCopilotInitialOpen = false,
  privateCopilotInitialShowAll = false,
  privateCopilotActions
}: {
  group: GroupConversationView
  accountId: AccountId
  messages: readonly MessageView[]
  localBots: readonly Bot[]
  activeRuns?: readonly UnifiedGroupAgentRunView[]
  endedRuns?: readonly EndedAgentRunView[]
  delegations?: readonly DelegationView[]
  onSend: (
    text: string,
    mentions?: MessageMentionView[],
    metadata?: Record<string, unknown>
  ) => void
  onRetry: (clientId: ClientMessageId) => void
  onDiscard: (clientId: ClientMessageId) => void
  onManageMembers: () => void
  initialDraft?: string
  onDraftChange?: (draft: string) => void
  nowMs?: number
  privateCopilotOverride?: PrivateCopilotConversationSnapshot | null
  privateCopilotInitialOpen?: boolean
  privateCopilotInitialShowAll?: boolean
  privateCopilotActions?: PrivateCopilotTrayActionOverrides
}): React.JSX.Element {
  const appearanceStyle = useNativeChatStoreAppearanceStyle()
  const rootRef = useRef<HTMLDivElement>(null)
  useNativeChatFontSize(true, rootRef)
  const inputRef = useRef<HTMLTextAreaElement>(null)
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
    inputRef,
    onDiscard
  })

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
  const [draft, setDraftText] = useState(initialDraft)
  const setDraft = useCallback(
    (text: string) => {
      setDraftText(text)
      onDraftChange?.(text)
    },
    [onDraftChange]
  )
  const privateCopilot = usePrivateCopilotConversation(accountId, group.id, privateCopilotOverride)
  const copilotTray = usePrivateCopilotTrayState(privateCopilot, privateCopilotInitialOpen)
  const insertPrivateDraftReply = useCallback(
    (replyText: string) => {
      const trimmed = replyText.trim()
      if (!trimmed) {
        return
      }
      const previous = draft
      const next = previous.trim() ? `${previous.trimEnd()}\n${trimmed}` : trimmed
      setDraft(next)
      setCaret(next.length)
      inputRef.current?.focus()
      toast.success('Added draft reply to composer', {
        action: {
          label: 'Undo',
          onClick: () => {
            setDraft(previous)
            setCaret(previous.length)
          }
        }
      })
    },
    [draft, setDraft]
  )
  const openDelegatedThread = useCallback(
    (botId: string, sessionId: string) => {
      const bot = localBots.find((entry) => entry.id === botId)
      if (bot) {
        openBotSession(bot, sessionId)
      }
    },
    [localBots]
  )
  const [caret, setCaret] = useState(initialDraft.length)
  const composerImages = useChatComposerImages({ disabled: isClosed })
  const documents = useChatDocuments({
    accountId,
    conversationId: group.id,
    kind: 'group',
    disabled: isClosed
  })
  const hasDraftText = draft.trim().length > 0
  const canSend =
    (hasDraftText || composerImages.images.length > 0 || documents.files.length > 0) &&
    !documents.busy

  const mentionHints = useMemo(() => buildGroupMentionHints(group, accountId), [group, accountId])
  const {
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
    consumeMentionsForSend
  } = useUnifiedGroupMentions({
    localBots,
    group,
    accountId,
    draft,
    setDraft,
    caret,
    setCaret,
    isClosed,
    initialDraft,
    inputRef
  })

  const editUnsentMessage = useEditGroupUnsentMessage(
    draft,
    handleDraftChange,
    inputRef,
    isClosed,
    onDiscard
  )

  const submitDraft = useCallback(async () => {
    if (isClosed || !canSend) {
      return
    }
    const trimmed = draft.trim()
    const stagedImages = composerImages.images
    const attachments = documents.files.length ? await documents.publish() : []
    if (attachments === null || !inputRef.current) {
      return
    }
    const mentionsToSend = consumeMentionsForSend(trimmed)
    let metadata = appendChatDocuments(buildMessageAttachmentsMetadata(stagedImages), attachments)
    if (interactions.quotedMessage) {
      metadata = buildQuotedMessageMetadata(interactions.quotedMessage, metadata)
    }
    if (activeThread) {
      metadata = buildThreadMessageMetadata(activeThread, metadata)
    }
    setDraft('')
    setCaret(0)
    interactions.clearQuote()
    composerImages.clearImages()
    documents.clear()
    onSend(trimmed, mentionsToSend, metadata)
  }, [
    activeThread,
    canSend,
    composerImages,
    consumeMentionsForSend,
    documents,
    draft,
    interactions,
    setDraft,
    isClosed,
    onSend
  ])

  const sendVoiceMessage = useCallback(
    (voice: ChatVoiceAttachment) => {
      if (isClosed) {
        return
      }
      let metadata: Record<string, unknown> | undefined = attachVoiceToMetadata(undefined, voice)
      if (interactions.quotedMessage) {
        metadata = buildQuotedMessageMetadata(interactions.quotedMessage, metadata)
      }
      if (activeThread) {
        metadata = buildThreadMessageMetadata(activeThread, metadata)
      }
      interactions.clearQuote()
      onSend('', undefined, metadata)
    },
    [activeThread, interactions, isClosed, onSend]
  )

  const handleComposerKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) {
      return
    }
    if (mentionTrigger && mentionCandidates.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionIndex((i) => (i + 1) % mentionCandidates.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setCaret(0)
        return
      }
      const chosen = mentionCandidates[activeMentionIndex]
      if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        !event.shiftKey &&
        chosen &&
        !chosen.disabled
      ) {
        event.preventDefault()
        pickMention(chosen)
        return
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      submitDraft()
    }
  }

  return (
    <div
      ref={rootRef}
      data-native-chat-root="true"
      tabIndex={-1}
      style={appearanceStyle}
      data-native-chat-scheme={appearanceStyle.colorScheme}
      onContextMenuCapture={contextMenu.onContextMenuCapture}
      onPointerDownCapture={contextMenu.onPointerDownCapture}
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

      <div className="relative flex min-h-0 flex-1 flex-col">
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
          highlightedMessageId={interactions.highlightedMessageId}
          anchoredDiscussionsByMessageId={activeThread ? undefined : anchoredDiscussionsByMessageId}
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
      </div>

      {interactions.selectionMode ? (
        <ConversationSelectionBar
          selectedCount={interactions.selectedIds.size}
          onCopy={interactions.copySelected}
          onForward={interactions.forwardSelected}
          onDelete={interactions.deleteSelected}
          onCancel={interactions.cancelSelectMode}
        />
      ) : isClosed ? (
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
          imageNotice={composerImages.notice}
          isDraggingImages={composerImages.isDraggingImages}
          aboveComposer={
            <>
              <ChatDevicePendingReviewNotice />
              <SharedBotApprovalStack conversationId={group.id} bots={localBots} />
            </>
          }
          onClearQuote={interactions.clearQuote}
          onHoverMentionIndex={setMentionIndex}
          onPickMention={pickMention}
          onDraftChange={handleDraftChange}
          onCaretChange={setCaret}
          onKeyDown={handleComposerKeyDown}
          onPasteCapture={composerImages.handlePasteCapture}
          onDragOver={composerImages.handleDragOver}
          onDragLeave={composerImages.handleDragLeave}
          onDrop={composerImages.handleDrop}
          onOpenImagePicker={composerImages.openImagePicker}
          onFileInputChange={composerImages.handleFileInputChange}
          onRemoveImage={composerImages.removeImage}
          onInsertAtMention={insertAtMention}
          onSendVoice={sendVoiceMessage}
          onSubmit={submitDraft}
        />
      )}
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
    </div>
  )
}

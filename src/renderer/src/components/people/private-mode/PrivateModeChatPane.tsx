import { NoticeSlot } from '@/components/ui/notice-slot'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure, type DescribedLoadFailure } from '@/lib/errors/describe-load-failure'
import type { ChatVoiceAttachment } from '../../../../../shared/conversations/chat-attachments'
import type { DirectConversationView } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import { ChatPaneFileDropOverlay } from '../../conversations/files/ChatPaneFileDropOverlay'
import { ConversationPinnedBar } from '../../conversations/message-actions/ConversationPinnedBar'
import { ConversationSelectionBar } from '../../conversations/message-actions/ConversationSelectionBar'
import { ThreadAnchorContextQuote } from '../../conversations/message-actions/ThreadAnchorContextQuote'
import {
  NativeChatDock,
  NativeChatDockTranscript
} from '../../native-chat/pane/dock/NativeChatDock'
import { usePrivateModeMessageFlow } from './use-private-mode-message-flow'
import { usePrivateModeSubscriptions } from './use-private-mode-subscriptions'
import { usePrivateSafetyFingerprint } from './use-private-safety-fingerprint'
import { DirectChatBotMentionOverlays } from '../DirectChatBotMentionBar'
import { SharedBotApprovalStack } from '../SharedBotApprovalCard'
import type { ContactView } from '../people-view-model'
import { PrivateKeyChangedBanner } from './PrivateKeyChangedBanner'
import { PrivateModeComposer } from './PrivateModeComposer'
import { PrivateModeTimeline } from './PrivateModeTimeline'
import { PrivateSafetyNumberDialog } from './PrivateSafetyNumberDialog'
import {
  defaultPrivateModeClient,
  PrivateModeRpcError,
  type PrivateModeClient
} from './private-mode-rpc'
import {
  extractBoundDeviceLabel,
  type PrivateBotPermissionRecord,
  type PrivateBotRunStatus,
  type PrivateChatMessage,
  type PrivateFileAttachmentItem,
  type PrivatePeerStatus
} from './private-mode-types'
import { dispatchPrivateModeVoiceMessage } from './private-mode-voice-send'
import { usePrivateModeBotMentions } from './use-private-mode-bot-mentions'
import { usePrivateModeStagedImages } from './use-private-mode-staged-images'

export type PrivateModeChatPaneProps = {
  person: Pick<ContactView, 'id' | 'name' | 'handle' | 'face'>
  accountId?: AccountId
  conversation?: DirectConversationView | null
  peerEndpointId: string
  status: PrivatePeerStatus
  client?: PrivateModeClient
  initialMessages?: PrivateChatMessage[]
  initialFiles?: PrivateFileAttachmentItem[]
  safetyDialogOpen: boolean
  floatingHeader?: React.ReactNode
  onSafetyDialogOpenChange: (open: boolean) => void
  onStatusChange?: (next: PrivatePeerStatus) => void
  onRegisterMentionTrigger?: (trigger: (() => void) | null) => void
}

export function PrivateModeChatPane({
  person,
  accountId,
  conversation = null,
  peerEndpointId,
  status,
  client = defaultPrivateModeClient,
  initialMessages,
  initialFiles,
  safetyDialogOpen,
  floatingHeader,
  onSafetyDialogOpenChange,
  onStatusChange,
  onRegisterMentionTrigger
}: PrivateModeChatPaneProps): React.JSX.Element {
  const ownBots = useBots()
  const paneRootRef = useRef<HTMLDivElement>(null)
  const followLatestRef = useRef<(() => void) | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [messages, setMessages] = useState<PrivateChatMessage[]>(initialMessages ?? [])
  const [files, setFiles] = useState<PrivateFileAttachmentItem[]>(initialFiles ?? [])
  const [privateBots, setPrivateBots] = useState<PrivateBotPermissionRecord[]>([])
  const [activeBotRuns, setActiveBotRuns] = useState<PrivateBotRunStatus[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)
  const [sendFailure, setSendFailure] = useState<DescribedLoadFailure | null>(null)
  const { fingerprint, loadingFingerprint, verifyingKey, fingerprintError, handleVerifyKey } =
    usePrivateSafetyFingerprint({
      client,
      peerEndpointId,
      safetyDialogOpen,
      status,
      onStatusChange
    })

  const boundDevice = extractBoundDeviceLabel(peerEndpointId)
  const keyChanged = status.trustState === 'KEY_CHANGED'
  const {
    origin,
    scopeKey,
    activeThread,
    anchoredDiscussionsByMessageId,
    openDiscussionThread,
    visibleMessages,
    interactions,
    contextMenu
  } = usePrivateModeMessageFlow({
    person,
    accountId,
    conversation,
    peerEndpointId,
    messages,
    paneRootRef,
    textareaRef
  })
  const activeThreadId = activeThread?.id ?? null
  const scopedActiveBotRuns = useMemo(
    () =>
      activeBotRuns.filter((run) =>
        activeThreadId ? run.threadId === activeThreadId : !run.threadId
      ),
    [activeBotRuns, activeThreadId]
  )
  const focusTextarea = useCallback(() => textareaRef.current?.focus(), [])
  const staged = usePrivateModeStagedImages({
    peerEndpointId,
    status,
    client,
    keyChanged,
    intakeDisabled: interactions.selectionMode,
    paneRootRef,
    setFiles,
    onStatusChange,
    onAfterStage: focusTextarea
  })
  const canSend =
    (draft.trim().length > 0 || staged.stagedImages.length > 0 || staged.stagedFiles.length > 0) &&
    !sending &&
    !keyChanged

  const botMentions = usePrivateModeBotMentions({
    person,
    accountId,
    conversation,
    peerEndpointId,
    status,
    client,
    ownBots,
    privateBots,
    setPrivateBots,
    draft,
    setDraft,
    textareaRef,
    keyChanged,
    onStatusChange,
    onError: setErrorBanner
  })

  useEffect(() => {
    onRegisterMentionTrigger?.(botMentions.insertAtMention)
    return () => onRegisterMentionTrigger?.(null)
  }, [botMentions.insertAtMention, onRegisterMentionTrigger])

  usePrivateModeSubscriptions({
    client,
    peerEndpointId,
    initialMessages,
    setMessages,
    setPrivateBots,
    setActiveBotRuns,
    setFiles
  })

  const handleSend = useCallback(async () => {
    const trimmed = draft.trim()
    const imagesToSend = staged.stagedImages
    const docsToSend = staged.stagedFiles
    if (
      (!trimmed && imagesToSend.length === 0 && docsToSend.length === 0) ||
      sending ||
      keyChanged
    ) {
      return
    }
    followLatestRef.current?.()
    setSending(true)
    setErrorBanner(null)
    setSendFailure(null)
    try {
      if (trimmed) {
        const mentionsToSend = await botMentions.consumeAndEnsureMentionsForSend(trimmed)
        const replyToMessageId = interactions.quotedMessage?.messageId
        const result = await client.sendPrivateMessage({
          peerEndpointId,
          body: trimmed,
          ...(replyToMessageId ? { replyToMessageId } : {}),
          ...(activeThread ? { threadId: activeThread.id } : {}),
          ...(mentionsToSend ? { mentions: mentionsToSend } : {})
        })
        setDraft('')
        interactions.clearQuote()
        setMessages((prev) =>
          prev.some((existing) => existing.messageId === result.message.messageId)
            ? prev
            : [...prev, result.message]
        )
        onStatusChange?.({
          ...status,
          activeTransport: result.activeTransport,
          pendingOutboxCount: result.delivered
            ? status.pendingOutboxCount
            : status.pendingOutboxCount + 1
        })
      }
      await staged.flushStagedImages(imagesToSend, docsToSend)
    } catch (err: unknown) {
      if (err instanceof PrivateModeRpcError && err.code === 'KEY_CHANGED') {
        onStatusChange?.({ ...status, trustState: 'KEY_CHANGED' })
      } else {
        console.error('[private-mode] sendPrivateMessage failed', err)
        setSendFailure(
          describeLoadFailure(
            err,
            translate('emptyState.privateChat.messageNoun', 'message'),
            translate,
            {
              title: translate('emptyState.privateChat.sendFailed', 'Couldn’t send message'),
              genericDescription: translate(
                'emptyState.privateChat.sendFailedDescription',
                'The message couldn’t be sent. Try again.'
              )
            }
          )
        )
      }
    } finally {
      setSending(false)
    }
  }, [
    activeThread,
    botMentions,
    client,
    draft,
    interactions,
    keyChanged,
    onStatusChange,
    peerEndpointId,
    sending,
    staged,
    status
  ])

  const handleSendVoice = useCallback(
    async (voice: ChatVoiceAttachment) => {
      if (sending || keyChanged) {
        return
      }
      followLatestRef.current?.()
      setSending(true)
      setErrorBanner(null)
      try {
        await dispatchPrivateModeVoiceMessage({
          voice,
          peerEndpointId,
          replyToMessageId: interactions.quotedMessage?.messageId,
          threadId: activeThread?.id,
          status,
          client,
          clearQuote: interactions.clearQuote,
          setMessages,
          onStatusChange,
          onError: setErrorBanner
        })
      } finally {
        setSending(false)
      }
    },
    [
      activeThread,
      client,
      interactions,
      keyChanged,
      onStatusChange,
      peerEndpointId,
      sending,
      status
    ]
  )

  return (
    <div
      ref={paneRootRef}
      onContextMenuCapture={contextMenu.onContextMenuCapture}
      onPointerDownCapture={contextMenu.onPointerDownCapture}
      {...staged.paneDropProps}
      className="relative flex min-h-0 flex-1 flex-col"
    >
      <NativeChatDockTranscript>
        <ConversationPinnedBar
          pinnedMessages={interactions.pinnedMessages}
          onJumpToMessage={interactions.jumpToMessage}
          onUnpin={interactions.unpin}
        />

        <NoticeSlot open={keyChanged} className="shrink-0">
          <PrivateKeyChangedBanner
            peerName={person.name}
            boundDeviceLabel={boundDevice}
            onReviewAndVerify={() => onSafetyDialogOpenChange(true)}
          />
        </NoticeSlot>

        {/* The notice slot slides the failure open and shut; its slide is the only motion. */}
        <NoticeSlot open={Boolean(sendFailure) || Boolean(errorBanner)} className="shrink-0">
          {sendFailure ? (
            <div data-private-mode-error="" className="border-b border-border px-2">
              <EmptyState
                size="row"
                kind={sendFailure.kind}
                animate={false}
                title={sendFailure.title}
                description={sendFailure.description}
                details={sendFailure.details}
              />
            </div>
          ) : errorBanner ? (
            <div
              role="alert"
              data-private-mode-error=""
              className="border-b border-border bg-destructive/10 px-4 py-1.5 text-xs text-destructive"
            >
              {errorBanner}
            </div>
          ) : null}
        </NoticeSlot>

        {floatingHeader}

        <PrivateModeTimeline
          peerName={person.name}
          peerFace={person.face}
          localEndpointId={status.localEndpointId}
          ownBots={ownBots}
          mentionHints={botMentions.mentionHints}
          messages={visibleMessages}
          activeBotRuns={scopedActiveBotRuns}
          resetKey={scopeKey}
          followLatestRef={followLatestRef}
          files={activeThread ? [] : files}
          onSaveReceivedFile={client.saveReceivedFile?.bind(client, peerEndpointId)}
          topContext={
            activeThread && origin ? (
              <ThreadAnchorContextQuote
                thread={activeThread}
                onJumpToAnchor={(anchorId) => {
                  useAppStore.getState().selectConversationThread(origin, null)
                  requestAnimationFrame(() => interactions.jumpToMessage(anchorId))
                }}
              />
            ) : null
          }
          highlightedMessageId={interactions.highlightedMessageId}
          anchoredDiscussionsByMessageId={activeThread ? undefined : anchoredDiscussionsByMessageId}
          selectionMode={interactions.selectionMode}
          selectedIds={interactions.selectedIds}
          onToggleSelect={interactions.toggleSelectMessage}
          onJumpToMessage={interactions.jumpToMessage}
          onOpenDiscussionThread={openDiscussionThread}
        />
      </NativeChatDockTranscript>

      {interactions.selectionMode ? (
        <NativeChatDock keepFloatingTerminalTriggerClear>
          <ConversationSelectionBar {...interactions.selectionBar} />
        </NativeChatDock>
      ) : (
        <PrivateModeComposer
          peerName={person.name}
          draft={draft}
          canSend={canSend}
          keyChanged={keyChanged}
          activeTransport={status.activeTransport}
          textareaRef={textareaRef}
          mentionHints={botMentions.mentionHints}
          stagedImages={staged.stagedImages.map((entry) => entry.attachment)}
          stagedFiles={staged.stagedFiles}
          attachmentNotice={staged.notice}
          quotedMessage={interactions.quotedMessage}
          onClearQuote={interactions.clearQuote}
          aboveComposer={<SharedBotApprovalStack conversationId={peerEndpointId} bots={ownBots} />}
          composerPopover={
            <DirectChatBotMentionOverlays
              personName={person.name}
              firstBringBot={botMentions.firstBringBot}
              bringingBot={botMentions.bringingBot}
              mentionOpen={Boolean(botMentions.mentionTrigger)}
              matchingBots={botMentions.matchingBots}
              mentionIndex={botMentions.mentionIndex}
              onHoverIndex={botMentions.setMentionIndex}
              onPickBot={botMentions.pickBot}
              onChoosePermission={botMentions.handlePermissionChoice}
              onDismissPermission={botMentions.dismissFirstBring}
            />
          }
          onDraftChange={(value, caret) => {
            setDraft(value)
            botMentions.syncTrigger(value, caret)
          }}
          onCaretSelect={botMentions.syncTrigger}
          onMentionKeyDown={botMentions.handleMentionKeyDown}
          onMentionClick={botMentions.insertAtMention}
          onSend={() => void handleSend()}
          onSendVoice={(voice) => void handleSendVoice(voice)}
          onFileSelected={(file) => void staged.handleFilesSelected([file])}
          onFilesSelected={(picked) => void staged.handleFilesSelected(picked)}
          onPasteCapture={staged.handlePasteCapture}
          onRemoveStagedImage={staged.removeStagedImage}
          onRemoveStagedFile={staged.removeStagedFile}
        />
      )}

      <PrivateSafetyNumberDialog
        open={safetyDialogOpen}
        peerName={person.name}
        peerEndpointId={peerEndpointId}
        activeTransport={status.activeTransport}
        fingerprint={fingerprint}
        loading={loadingFingerprint}
        verifying={verifyingKey}
        error={fingerprintError}
        onOpenChange={onSafetyDialogOpenChange}
        onVerify={(opts) => void handleVerifyKey(opts)}
      />
      {contextMenu.menu}
      {interactions.dialogs}
      {staged.isDragActive ? <ChatPaneFileDropOverlay /> : null}
    </div>
  )
}

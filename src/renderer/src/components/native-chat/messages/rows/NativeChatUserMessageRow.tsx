import { VoiceMessageBubble } from '@/components/voice/VoiceMessageBubble'
import { NativeChatResendAction } from '../../composer/resend/NativeChatResendAction'
import { NativeChatResendActions } from '../../composer/resend/native-chat-resend-context'
import { useContext } from 'react'
import { NativeChatSetupButton } from '../../host-access/NativeChatSetupButton'
import { NativeChatTranscriptSignInNotice } from '../../host-access/NativeChatSignInRow'
import { NativeChatUserBubble } from './NativeChatUserBubble'
import { Clock, Goal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { AUTOMATION_RESULT_NOTE_COPY } from '../../../../../../shared/bots/bot-automation-result-note'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { isNativeChatTemporaryUserMessage } from '../../../../../../shared/native-chat/transcript/pending-sends/native-chat-pending-sends'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatDeliveryNotice } from './NativeChatMessageRow'
import { NativeChatRewindAction } from '../actions/NativeChatRewindAction'
import type { NativeChatRewindSurface } from '../actions/use-native-chat-rewind-host'
import { NativeChatUserMessageBody } from './NativeChatUserMessageBody'
import { NativeChatCopyButton } from '../actions/NativeChatCopyButton'
import { NativeChatReplyAction } from '../actions/NativeChatReplyAction'
import { NativeChatReplyQuoteChip } from '../../composer/reply/NativeChatReplyQuoteChip'
import { nativeChatReplyQuoteOf } from '../../composer/reply/native-chat-reply-quote'
import { NativeChatMessageTimestamp } from './NativeChatMessageTimestamp'
import { useFoldedIntoBotRequest } from '../../bot-request-folded-mail'
import { NATIVE_CHAT_ROW_LANDING_RING } from './native-chat-row-landing-ring'
import { NativeChatBotFindUnfoldedContext } from '../../viewport/find/native-chat-find-query'
import { NativeChatAgentMessageCard } from './NativeChatAgentMessageCard'
import { NativeChatAgentMessageSenders } from '../agent-senders/NativeChatAgentMessageSenders'
import { NativeChatConnectorAskerTag } from '../../NativeChatConnectorAskerTag'
import { NativeChatTypedByTag, useOtherPersonTypist } from '../../NativeChatTypedByTag'
import {
  NativeChatSlackMirrorPostLine,
  NativeChatSlackMirrorTag,
  useNativeChatSlackMirrorPost
} from '../../slack-mirror/NativeChatSlackMirrorPost'
import { slackMirrorPostLine } from '../../../../../../shared/connectors/slack-mirror-post-line'
import { NativeChatConnectorNoAccessNote } from '../../NativeChatConnectorNoAccessNote'
import { NativeChatDetailsDisclosure } from '../diagnostics/NativeChatProviderDetails'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { NativeChatAttachmentFiles } from '../../media/text/NativeChatTextAttachments'
import { nativeChatFileOnlyPaths } from '../../media/text/native-chat-local-copy-file'
import { userPromptAttachmentCopy } from './user-prompt-attachment-copy'
import type { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'

const USER_META_REVEAL =
  'transition-opacity can-hover:pointer-events-none can-hover:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 [.group:has(:focus-visible)_&]:pointer-events-auto [.group:has(:focus-visible)_&]:opacity-100'

/** Quiet dashed-ring clock beside a pending busy-bot follow-up pill; fades out once picked up. */
function WaitingFollowUpMarker({
  waiting,
  label
}: {
  waiting: boolean
  label: string
}): React.JSX.Element {
  const icon = (
    <svg
      width={13}
      height={13}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.5" strokeDasharray="3.2 2.8" />
      <path d="M12 7.2v4.8l3 1.7" />
    </svg>
  )

  if (!waiting) {
    return (
      <span
        data-native-chat-find-skip
        aria-hidden="true"
        className="pointer-events-none inline-flex shrink-0 items-center justify-center text-chat-foreground-faint/85 opacity-0 transition-opacity duration-200 motion-reduce:transition-none"
      >
        {icon}
      </span>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-native-chat-find-skip
          data-native-chat-waiting-marker="true"
          role="img"
          title={label}
          aria-label={label}
          className="inline-flex shrink-0 cursor-default select-none items-center justify-center text-chat-foreground-faint/85 opacity-100 transition-opacity duration-200 motion-reduce:transition-none"
        >
          {icon}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copy, time and rewind reveal on hover; a send still in flight keeps no rewind. A prompt that is only an image or file copies that. */
function UserMessageMeta({
  markdown,
  messageId,
  timestamp,
  sending,
  replyable,
  canResend,
  rewind,
  endsRow,
  copyAttachment
}: {
  markdown: string
  messageId: string
  timestamp: number | null
  sending: boolean
  /** Delivered, so its id is the message's own: a sending or not-sent row's id goes away. */
  replyable: boolean
  canResend: boolean
  rewind?: { itemId: string; surface: NativeChatRewindSurface }
  /** Nothing draws under it, so where hover reveals it, it lies in the gap below and takes no height. */
  endsRow: boolean
  copyAttachment?: (control: Element) => Promise<boolean>
}): React.JSX.Element | null {
  if (!markdown && timestamp === null && !rewind && !copyAttachment) {
    return null
  }
  return (
    <div
      // Hover-only, so find skips it.
      data-native-chat-find-skip
      data-native-chat-user-hover-actions={endsRow ? '' : undefined}
      className={cn(
        'flex select-none items-center gap-1',
        USER_META_REVEAL,
        // A 16px strip in the block gap, spanning the row so a pointer moving down keeps it shown;
        // its 24px buttons overhang it evenly, so while shown it sits above the next row, whose top
        // its hover fill and focus ring reach into.
        endsRow &&
          'can-hover:absolute can-hover:inset-x-0 can-hover:top-full can-hover:h-4 can-hover:justify-end group-hover:z-10 [.group:has(:focus-visible)_&]:z-10'
      )}
    >
      {markdown || copyAttachment ? (
        <NativeChatCopyButton text={markdown} copyAttachment={copyAttachment} />
      ) : null}
      {markdown && replyable ? (
        <NativeChatReplyAction source={{ messageId, author: 'user', text: markdown }} />
      ) : null}
      {canResend && !sending ? <NativeChatResendAction messageId={messageId} /> : null}
      <NativeChatMessageTimestamp timestamp={timestamp} focusable />
      {rewind && !sending ? (
        <NativeChatRewindAction itemId={rewind.itemId} rewind={rewind.surface} />
      ) : null}
    </div>
  )
}

export function NativeChatUserMessageRow({
  message,
  markdown,
  prose,
  rowRef,
  onRefolded,
  runtimeContext,
  structuredAttachments = false,
  rewind,
  deliveryNotice
}: {
  message: NativeChatMessage
  markdown: string
  prose: ReturnType<typeof deriveNativeChatRowContent>['prose']
  rowRef: React.RefObject<HTMLDivElement | null>
  onRefolded: () => void
  structuredAttachments?: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  rewind?: NativeChatRewindSurface
  deliveryNotice?: NativeChatDeliveryNotice
}): React.JSX.Element {
  const t = useTranslate()
  // Agent-authored input belongs to the turn but uses a left-aligned sender row instead of the person’s bubble.
  const from = message.from
  const followUp = !from && !deliveryNotice?.text ? message.botFollowUp : undefined
  const sending = deliveryNotice?.sending === true || followUp?.waiting === true
  // Only the transcript's own message keeps its id: a pending send or launch prompt loses it on
  // settling, with or without a delivery notice, and so does a sending or not-sent row.
  const replyable = deliveryNotice === undefined && !isNativeChatTemporaryUserMessage(message)
  const editing = useContext(NativeChatResendActions)?.targetId === message.id
  const slackPost = useNativeChatSlackMirrorPost(message.id)
  const typist = useOtherPersonTypist(message.typist)
  // A bot request's answer shows on its card, not as a mailbox pointer.
  const folded = useFoldedIntoBotRequest(from)
  const unfoldedForFind = useContext(NativeChatBotFindUnfoldedContext)
  // A Slack message draws its markup; copy keeps `markdown`, its readable form.
  const drawn = message.drawnMarkdown
  if (folded && !unfoldedForFind) {
    return <div ref={rowRef} hidden />
  }
  // The quote a reply carries is for the agent; the user sees it as one compact line.
  const replyQuote = from ? null : nativeChatReplyQuoteOf(markdown)
  const shownMarkdown = replyQuote?.rest ?? markdown
  const spokenWords = message.voice?.transcript ?? markdown
  const copyAttachment = userPromptAttachmentCopy({
    words: spokenWords,
    voice: message.voice !== undefined,
    structuredAttachments,
    prose,
    runtimeContext
  })
  const waitingLabel = t('components.native-chat.waitingToBeRead', 'Waiting to be read')
  // Nothing but files: they are the message, so they take a bubble's place instead of sitting in one.
  const hasOther = drawn !== undefined || replyQuote || prose.some((b) => b.type === 'image-ref')
  const filesAlone = structuredAttachments && !hasOther ? nativeChatFileOnlyPaths(markdown) : []
  const userBubble = from ? null : message.voice ? (
    <VoiceMessageBubble
      key={message.voice.id}
      messageId={message.id}
      voice={message.voice}
      variant="own"
    />
  ) : filesAlone.length > 0 ? (
    <NativeChatAttachmentFiles
      paths={filesAlone}
      layout="standalone"
      tone="own"
      runtimeContext={runtimeContext}
    />
  ) : (
    <NativeChatUserBubble
      className={cn(
        'select-text',
        followUp &&
          'transition-[background-color,color] duration-200 motion-reduce:transition-none',
        followUp?.waiting && 'native-chat-user-bubble-waiting'
      )}
    >
      <NativeChatImageAttachments
        blocks={prose}
        runtimeContext={runtimeContext}
        enablePreview={runtimeContext !== undefined || message.attachmentPreviews !== undefined}
        localPreviews={message.attachmentPreviews}
        stableOrder
      />
      {replyQuote ? <NativeChatReplyQuoteChip quote={replyQuote} /> : null}
      {markdown ? (
        <NativeChatUserMessageBody
          messageId={message.id}
          markdown={shownMarkdown}
          drawnMarkdown={drawn}
          structuredAttachments={structuredAttachments}
          runtimeContext={runtimeContext}
          onRefolded={onRefolded}
        />
      ) : null}
    </NativeChatUserBubble>
  )
  return (
    <div
      ref={rowRef}
      data-native-chat-follow-up={followUp ? (followUp.waiting ? 'waiting' : 'read') : undefined}
      // Read by the context menu: only rows showing the hover copy or rewind offer them there.
      data-native-chat-message-id={markdown ? message.id : undefined}
      data-native-chat-resend-target={editing ? '' : undefined}
      data-voice-note-row={message.voice ? '' : undefined}
      data-native-chat-message-author={from ? undefined : 'user'}
      // Read by the context menu, so it offers Reply only where the row's own Reply shows.
      data-native-chat-reply-unavailable={from || replyable ? undefined : ''}
      data-native-chat-rewind-item={rewind && !sending ? message.id : undefined}
      data-native-chat-slack-posted={slackPost?.state === 'posted' ? message.id : undefined}
      className={cn(
        'group relative flex flex-col gap-0.5',
        !editing && NATIVE_CHAT_ROW_LANDING_RING,
        from ? 'items-start' : 'items-end'
      )}
    >
      {!from && message.asker ? <NativeChatConnectorAskerTag asker={message.asker} /> : null}
      {!from && !message.asker && (message.itemOwner || typist || slackPost?.state === 'posted') ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5">
          {message.itemOwner ? (
            <NativeChatAgentMessageSenders
              itemOwner={message.itemOwner}
              chatWorktreeId={runtimeContext?.worktreeId ?? null}
              target={runtimeContext?.target}
              queued
            />
          ) : null}
          {typist ? <NativeChatTypedByTag typist={typist} /> : null}
          {slackPost?.state === 'posted' ? (
            <NativeChatSlackMirrorTag nameless={typist !== undefined} />
          ) : null}
        </div>
      ) : null}
      {message.asker?.noAccess ? (
        <NativeChatConnectorNoAccessNote messageId={message.id} asker={message.asker} />
      ) : null}
      {from ? (
        <NativeChatAgentMessageCard
          message={message}
          from={from}
          textAttachmentContent={structuredAttachments ? markdown : undefined}
          runtimeContext={runtimeContext}
          onRefolded={onRefolded}
        />
      ) : followUp ? (
        <div className="flex w-full items-center justify-end gap-2">
          <WaitingFollowUpMarker waiting={followUp.waiting} label={waitingLabel} />
          {userBubble}
        </div>
      ) : (
        userBubble
      )}
      {message.sentAs === 'goal' ? (
        <div className="flex items-center gap-1 text-xs text-chat-foreground-faint">
          <Goal className="size-3" aria-hidden />
          <span>{t('components.native-chat.goal.sentAsGoal', 'Sent as goal')}</span>
        </div>
      ) : null}
      {message.automationResultsCarried ? (
        <p className="text-2xs text-chat-foreground-faint">
          {message.automationResultsCarried === 1
            ? t(
                'components.native-chat.automationResult.sentWithOne',
                AUTOMATION_RESULT_NOTE_COPY.sentWithOne
              )
            : t(
                'components.native-chat.automationResult.sentWithMany',
                AUTOMATION_RESULT_NOTE_COPY.sentWithMany,
                { count: message.automationResultsCarried }
              )}
        </p>
      ) : null}
      {!from && !followUp?.waiting ? (
        <UserMessageMeta
          markdown={spokenWords}
          copyAttachment={copyAttachment}
          messageId={message.id}
          timestamp={message.timestamp}
          sending={sending}
          replyable={replyable}
          canResend={replyable && !message.voice}
          {...(rewind ? { rewind: { itemId: message.id, surface: rewind } } : {})}
          endsRow={
            Boolean(message.voice) ||
            (slackMirrorPostLine(slackPost) === null &&
              deliveryNotice?.text === undefined &&
              !deliveryNotice?.detail)
          }
        />
      ) : null}
      {from ? null : <NativeChatSlackMirrorPostLine itemId={message.id} post={slackPost} />}
      {deliveryNotice?.text !== undefined && deliveryNotice.signIn ? (
        <NativeChatTranscriptSignInNotice
          agentName={deliveryNotice.signIn.agentName}
          account={deliveryNotice.signIn.account}
          rowId={message.id}
          sent
          className="max-w-[85%]"
          fallback={() => <NativeChatDeliveryLine notice={deliveryNotice} rowId={message.id} />}
        />
      ) : deliveryNotice?.text !== undefined ? (
        <NativeChatDeliveryLine notice={deliveryNotice} rowId={message.id} />
      ) : null}
      {deliveryNotice?.detail ? (
        <div className="max-w-[85%]">
          <NativeChatDetailsDisclosure
            summary={t('components.native-chat.notices.details', 'Details')}
          >
            {deliveryNotice.detail}
          </NativeChatDetailsDisclosure>
        </div>
      ) : null}
    </div>
  )
}

/** A refused send's words, under its message. */
function NativeChatDeliveryLine({
  notice,
  rowId
}: {
  notice: Extract<NativeChatDeliveryNotice, { text: string }>
  rowId: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      className={cn(
        'flex max-w-[85%] flex-wrap items-center gap-2 text-2xs',
        notice.waiting ? 'gap-1.5 text-chat-foreground-faint' : 'text-destructive/80'
      )}
    >
      {notice.waiting ? <Clock className="size-3 shrink-0" aria-hidden /> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{notice.text}</span>
      <NativeChatSetupButton failureKind={notice.failureKind} rowId={rowId} />
      {notice.onSend ? (
        <Button type="button" variant="ghost" size="xs" onClick={notice.onSend}>
          {t('components.native-chat.queuedMessages.send', 'Send')}
        </Button>
      ) : null}
      {notice.onSendAgain ? (
        <Button type="button" variant="ghost" size="xs" onClick={notice.onSendAgain}>
          {t('components.native-chat.sharedHeld.sendAgain', 'Send again')}
        </Button>
      ) : null}
      {notice.onEdit ? (
        <Button type="button" variant="ghost" size="xs" onClick={notice.onEdit}>
          {t('components.native-chat.editDeliveryNotice', 'Edit')}
        </Button>
      ) : null}
      {notice.onDismiss ? (
        <Button type="button" variant="ghost" size="xs" onClick={notice.onDismiss}>
          {t('components.native-chat.dismissDeliveryNotice', 'Dismiss')}
        </Button>
      ) : null}
    </div>
  )
}

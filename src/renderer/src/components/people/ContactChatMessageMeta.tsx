import { useMessageEdit } from './message-edit'
import { AlertCircle, Check, CheckCheck, Clock, Copy, CornerUpLeft, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type {
  ClientMessageId,
  MessageFailureReason,
  MessageView
} from '../../../../shared/conversations/chat-view'
import { NativeChatMessageTimestamp } from '../native-chat/messages/rows/NativeChatMessageTimestamp'
import { splitMessageBodyWithMentions, type MentionLabelHint } from './message-mention-segments'

/** Unified Bot owner attribution badge shared by Group chat, 1:1 DM, and Private Mode. */
export function formatBotOwnerBadge(args: {
  isOwnOwner: boolean
  ownerName?: string | null
  t: ReturnType<typeof useTranslate>
}): string {
  if (args.isOwnOwner) {
    return args.t('people.chat.ownerYou', 'Owner · You')
  }
  const trimmed = args.ownerName?.trim()
  if (trimmed) {
    return args.t('bots.groups.ownerAttribution', 'Owner · {{owner}}', { owner: trimmed })
  }
  return args.t('bots.groups.botTag', 'Bot')
}

export function renderHighlightedMessageBody(
  body: string,
  mentions: MessageView['mentions'],
  peerName: string,
  mentionHints?: readonly MentionLabelHint[]
): React.ReactNode {
  const combinedHints: MentionLabelHint[] = mentionHints
    ? [...mentionHints]
    : peerName
      ? [{ kind: 'person', label: peerName }]
      : []
  const segments = splitMessageBodyWithMentions(body, mentions, combinedHints)
  if (segments.length === 1 && segments[0]?.kind === 'text') {
    return body
  }
  return segments.map((segment, index) =>
    segment.kind === 'mention' ? (
      <span
        key={index}
        data-message-mention={segment.mentionKind}
        className="rounded-[5px] bg-callout-note/14 px-1 py-[0.5px] font-medium text-callout-note"
      >
        {segment.text}
      </span>
    ) : (
      <span key={index}>{segment.text}</span>
    )
  )
}

export function OutgoingHoverMeta({
  message,
  timestamp
}: {
  message: MessageView
  timestamp: number | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="inline-flex items-center gap-1 px-1 text-2xs text-chat-foreground-faint">
      {!message.editedAt && (
        <NativeChatMessageTimestamp timestamp={timestamp} className="text-2xs" />
      )}
      {message.state === 'queued' ? (
        <Clock
          className="size-3 shrink-0"
          data-receipt-state="queued"
          aria-label={t('people.chat.stateQueued', 'Queued')}
        />
      ) : message.state === 'sending' ? (
        <Clock
          className="size-3 shrink-0"
          data-receipt-state="sending"
          aria-label={t('people.chat.stateSending', 'Sending…')}
        />
      ) : message.state === 'sent' ? (
        <Check
          className="size-3 shrink-0"
          data-receipt-state="sent"
          aria-label={t('people.chat.stateSent', 'Sent')}
        />
      ) : message.state === 'delivered' ? (
        <CheckCheck
          className="size-3 shrink-0"
          data-receipt-state="delivered"
          aria-label={t('people.chat.stateDelivered', 'Delivered')}
        />
      ) : (
        <CheckCheck
          className="size-3 shrink-0 text-chat-foreground-strong"
          data-receipt-state="read"
          aria-label={t('people.chat.stateRead', 'Read')}
        />
      )}
    </span>
  )
}

function EditedTime({ message, timestamp }: { message: MessageView; timestamp: number | null }) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const date = new Date(message.editedAt ?? '')
  if (!Number.isFinite(date.getTime())) {
    return null
  }
  const time = date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium' })
  return (
    <div className="mt-0.5 flex items-center gap-1 px-1 text-2xs text-chat-foreground-faint">
      <Tooltip>
        <TooltipTrigger asChild>
          <time tabIndex={0} dateTime={date.toISOString()} data-message-edited="">
            {t('people.chat.edited', '(edited)')}
          </time>
        </TooltipTrigger>
        <TooltipContent side="left" sideOffset={6} variant="borderless">
          {t('people.chat.editedAt', 'Edited {{time}}', { time })}
        </TooltipContent>
      </Tooltip>
      <NativeChatMessageTimestamp timestamp={timestamp} className="text-2xs" />
    </div>
  )
}

export function ContactChatHoverActions({
  align,
  message,
  timestamp,
  copied,
  onCopy,
  onReply
}: {
  align: 'left' | 'right'
  message: MessageView
  timestamp: number | null
  copied: boolean
  onCopy: () => void
  onReply?: (message: MessageView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const start = useMessageEdit()?.start(message.clientId)
  const editLabel = t('people.chat.editMessage', 'Edit message')
  return (
    <>
      {message.editedAt && <EditedTime message={message} timestamp={timestamp} />}
      <div
        data-message-hover-actions=""
        className={
          align === 'left'
            ? 'pointer-events-none absolute top-full left-0 z-10 flex w-max max-w-full items-center pt-0.5 opacity-0 transition-opacity duration-150 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100'
            : 'pointer-events-none absolute top-full right-0 z-10 flex w-max max-w-full items-center pt-0.5 opacity-0 transition-opacity duration-150 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100'
        }
      >
        <div className="flex items-center gap-0.5 rounded-lg bg-popover px-1 py-0.5 shadow-[0_3px_16px_rgb(0_0_0/0.10)] dark:bg-muted dark:shadow-lg">
          {align === 'left' && !message.editedAt ? (
            <NativeChatMessageTimestamp
              timestamp={timestamp}
              className="px-1 text-2xs text-chat-foreground-faint"
            />
          ) : null}
          {start && (
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={editLabel}
              title={editLabel}
              onClick={start}
            >
              <Pencil className="size-3.5" />
            </Button>
          )}
          {align === 'right' && onReply ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={t('people.chat.reply', 'Reply')}
              onClick={() => onReply(message)}
            >
              <CornerUpLeft className="size-3" />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={t('people.chat.copy', 'Copy')}
            onClick={onCopy}
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          </Button>
          {align === 'left' && onReply ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={t('people.chat.reply', 'Reply')}
              onClick={() => onReply(message)}
            >
              <CornerUpLeft className="size-3" />
            </Button>
          ) : null}
          {align === 'right' ? <OutgoingHoverMeta message={message} timestamp={timestamp} /> : null}
        </div>
      </div>
    </>
  )
}

/** The small red mark beside an unsent bubble; the reason is its tooltip and accessible name. */
export function FailedSendMark({
  message,
  isGroup = false
}: {
  message: MessageView
  isGroup?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const reason = failureReasonLabel(message.failureReason, t, isGroup)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-message-failed-mark={message.clientId}
          aria-label={reason}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <AlertCircle className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="max-w-64">
        {reason}
      </TooltipContent>
    </Tooltip>
  )
}

function UnsentActionDot(): React.JSX.Element {
  return <span aria-hidden>·</span>
}

export function OutgoingFailedLine({
  message,
  isGroup = false,
  onRetry,
  onEdit,
  onDiscard
}: {
  message: MessageView
  isGroup?: boolean
  onRetry: (clientId: ClientMessageId) => void
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
}): React.JSX.Element {
  const t = useTranslate()
  const openAccountSettings = (): void => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'knotport-account', repoId: null })
    state.openSettingsPage()
  }
  return (
    <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1 px-1 text-2xs leading-4 text-chat-foreground-faint">
      <span className="min-w-0 text-end font-medium wrap-break-word text-destructive">
        {message.failureReason?.startsWith('bot-') &&
        message.failureReason !== 'bot-signature-rejected' &&
        !(isGroup && message.failureReason === 'bot-not-in-group') ? (
          <>{t('people.chat.notSent', 'Not sent')} · </>
        ) : null}
        {failureReasonLabel(message.failureReason, t, isGroup)}
      </span>
      <span className="inline-flex flex-wrap items-center justify-end gap-x-1">
        {message.failureReason === 'device-pending-review' ? (
          <>
            <Button
              type="button"
              variant="link-muted"
              size="inlineInherit"
              data-message-account-settings={message.clientId}
              onClick={openAccountSettings}
            >
              {t('people.chat.accountSettings', 'Account Settings')}
            </Button>
            <UnsentActionDot />
          </>
        ) : null}
        <Button
          type="button"
          variant="link-muted"
          size="inlineInherit"
          data-message-retry={message.clientId}
          onClick={() => onRetry(message.clientId)}
        >
          {t('people.chat.retry', 'Retry')}
        </Button>
        {onEdit ? (
          <>
            <UnsentActionDot />
            <Button
              type="button"
              variant="link-muted"
              size="inlineInherit"
              data-message-edit={message.clientId}
              onClick={() => onEdit(message)}
            >
              {t('people.chat.editUnsent', 'Edit')}
            </Button>
          </>
        ) : null}
        <UnsentActionDot />
        <Button
          type="button"
          variant="link-muted"
          size="inlineInherit"
          data-message-discard={message.clientId}
          onClick={() => onDiscard(message.clientId)}
        >
          {t('people.chat.discard', 'Discard')}
        </Button>
      </span>
    </div>
  )
}

function failureReasonLabel(
  reason: MessageFailureReason | null,
  t: ReturnType<typeof useTranslate>,
  isGroup: boolean
): string {
  switch (reason) {
    case 'blocked':
      return t('people.chat.failedBlocked', 'Not sent — you can’t message this person')
    case 'device-pending-review':
      return isGroup
        ? t('people.chat.failedDevicePendingReview', 'Not sent — this device is pending review')
        : t('people.chat.failedConfirmDevice', 'Not sent. Confirm this device in Account Settings.')
    case 'forbidden':
      return isGroup
        ? t('people.chat.failedGroupForbidden', 'Not sent — you can’t send messages in this group')
        : t('people.chat.failedForbidden', 'Not sent — you don’t have permission to send here')
    case 'not-contact':
      return isGroup
        ? t('people.chat.failedGroupForbidden', 'Not sent — you can’t send messages in this group')
        : t('people.chat.failedNotContact', 'Not sent — no longer a contact')
    case 'peer-unavailable':
      return t('people.chat.failedPeerUnavailable', 'Not sent — person is unavailable')
    case 'too-large':
      return t('people.chat.failedTooLarge', 'Not sent — message is too long')
    case 'closed':
      return t('people.chat.failedClosed', 'Not sent — this group is closed')
    case 'bot-not-in-group':
      return isGroup
        ? t('people.chat.failedBotNotInGroup', 'Not sent — that bot is not in this group')
        : t(
            'people.chat.failedBotNotInDirectChat',
            'That bot is unavailable in this chat. Choose a bot from the mention list.'
          )
    case 'bot-signature-rejected':
      return t(
        'people.chat.failedBotSignature',
        'Not sent. The bot command signature could not be verified.'
      )
    case 'bot-host-unavailable':
      return t(
        'people.chat.botHostUnavailable',
        'This bot is unavailable. Ask its owner to check the computer that hosts it.'
      )
    case 'bot-not-registered':
      return t(
        'people.chat.botNotRegistered',
        'This bot hasn’t synced yet. Try again after it connects.'
      )
    case 'bot-ownership-forbidden':
      return t(
        'people.chat.botOwnershipForbidden',
        'This bot belongs to another account. Choose a bot owned by this account.'
      )
    case 'bot-mention-owner-only':
      return t(
        'people.chat.failedBotAskOwner',
        'Only its owner can mention this bot. Ask them to share it.'
      )
    case 'bot-unavailable':
      return t(
        'people.chat.failedChooseAvailableBot',
        'This bot is unavailable. Choose another bot.'
      )
    case 'last-group-admin':
    case 'last-group-member':
    case 'invite-invalid':
    case 'delegation-forbidden':
    case 'delegation-contacts-only':
    case 'delegation-disabled':
    case 'delegation-pass-not-allowed':
    case 'delegation-state-conflict':
    case 'empty':
    case 'rejected':
    case null:
      return t('people.chat.failedGeneric', 'Not sent')
  }
}

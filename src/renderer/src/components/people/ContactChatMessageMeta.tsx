import { useMessageEdit } from './message-edit'
import { Check, CheckCheck, Clock, Copy, CornerUpLeft, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { NativeChatMessageTimestamp } from '../native-chat/messages/rows/NativeChatMessageTimestamp'
import { renderPeopleLinks } from './people-message-links'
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
  mentionHints: readonly MentionLabelHint[]
): React.ReactNode {
  const segments = splitMessageBodyWithMentions(body, mentions, mentionHints)
  if (segments.length === 1 && segments[0]?.kind === 'text') {
    return renderPeopleLinks(body)
  }
  return segments.map((segment, index) =>
    segment.kind === 'mention' ? (
      <span
        key={index}
        data-message-mention={segment.mentionKind}
        className="rounded-[5px] bg-chat-mention-surface px-1 py-[0.5px] font-medium text-chat-mention-ink"
      >
        {segment.text}
      </span>
    ) : (
      renderPeopleLinks(segment.text)
    )
  )
}

/** Sent, delivered and read stay quiet until read, which takes the theme's accent. */
function MessageReceipt({ message }: { message: MessageView }): React.JSX.Element | null {
  const t = useTranslate()
  switch (message.state) {
    case 'queued':
    case 'sending':
      return (
        <Clock
          className="size-3 shrink-0"
          data-receipt-state={message.state}
          role="img"
          aria-label={
            message.state === 'queued'
              ? t('people.chat.stateQueued', 'Queued')
              : t('people.chat.stateSending', 'Sending…')
          }
        />
      )
    case 'sent':
      return (
        <Check
          className="size-3 shrink-0"
          data-receipt-state="sent"
          role="img"
          aria-label={t('people.chat.stateSent', 'Sent')}
        />
      )
    case 'delivered':
      return (
        <CheckCheck
          className="size-3.5 shrink-0"
          data-receipt-state="delivered"
          role="img"
          aria-label={t('people.chat.stateDelivered', 'Delivered')}
        />
      )
    case 'read':
      return (
        <CheckCheck
          className="size-3.5 shrink-0 text-chat-read-receipt"
          data-receipt-state="read"
          role="img"
          aria-label={t('people.chat.stateRead', 'Read')}
        />
      )
    case 'failed':
    case 'local':
      return null
  }
}

function EditedMark({ editedAt }: { editedAt: string }): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const date = new Date(editedAt)
  if (!Number.isFinite(date.getTime())) {
    return null
  }
  const time = date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium' })
  return (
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
  )
}

/** The time in a message's bottom right corner, always shown, with your own message's receipt. */
export function MessageCornerMeta({
  message,
  isOwn
}: {
  message: MessageView
  isOwn: boolean
}): React.JSX.Element {
  const createdAtMs = Date.parse(message.createdAt)
  return (
    <span
      data-message-meta=""
      data-native-chat-find-skip
      className="ml-auto inline-flex shrink-0 items-center gap-1 self-end text-2xs leading-4 whitespace-nowrap text-chat-foreground-faint select-none"
    >
      {message.editedAt ? <EditedMark editedAt={message.editedAt} /> : null}
      <NativeChatMessageTimestamp
        timestamp={Number.isFinite(createdAtMs) ? createdAtMs : null}
        timeOnly
        // The hover actions are open above it.
        tooltipSide="bottom"
        className="text-2xs"
      />
      {isOwn ? <MessageReceipt message={message} /> : null}
    </span>
  )
}

/** Tucks the corner meta beside a short text's last line, and under text that needs the width. */
export function MessageTextWithMeta({
  children,
  message,
  isOwn
}: {
  children: React.ReactNode
  message: MessageView
  isOwn: boolean
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-end gap-x-2.5">
      <div data-message-text="" className="max-w-full min-w-0 grow">
        {children}
      </div>
      <MessageCornerMeta message={message} isOwn={isOwn} />
    </div>
  )
}

export function ContactChatHoverActions({
  align,
  placement,
  message,
  copied,
  onCopy,
  onReply
}: {
  align: 'left' | 'right'
  /**
   * `above` clears the bubble. `name` sits on the sender's line, in room kept beside the name. `run`
   * straddles the 2px between stacked bubbles, reaching only into the padding above and below it.
   */
  placement: 'above' | 'name' | 'run'
  message: MessageView
  copied: boolean
  onCopy: () => void
  onReply?: (message: MessageView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const start = useMessageEdit()?.start(message.clientId)
  const editLabel = t('people.chat.editMessage', 'Edit message')
  const copyLabel = copied
    ? t('components.native-chat.copyMessage.copied', 'Copied')
    : t('people.chat.copy', 'Copy')
  const reply = onReply ? (
    <Button
      type="button"
      variant="ghost-muted"
      size="icon-xs"
      className="h-5"
      aria-label={t('people.chat.reply', 'Reply')}
      onClick={() => onReply(message)}
    >
      <CornerUpLeft className="size-3" />
    </Button>
  ) : null
  return (
    <div
      data-message-hover-actions=""
      className={cn(
        'pointer-events-none absolute right-0 z-10 flex w-max items-center opacity-0 transition-opacity duration-150 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100',
        placement === 'above' && 'bottom-full pb-1',
        placement === 'name' && '-top-0.5',
        placement === 'run' && '-top-2.5'
      )}
    >
      <div className="flex h-5 items-center gap-0.5 rounded-md bg-popover px-0.5 shadow-[0_3px_16px_rgb(0_0_0/0.10)] dark:bg-muted dark:shadow-lg">
        {start && (
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            className="h-5"
            aria-label={editLabel}
            title={editLabel}
            onClick={start}
          >
            <Pencil className="size-3" />
          </Button>
        )}
        {align === 'right' ? reply : null}
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          className="h-5"
          aria-label={copyLabel}
          onClick={onCopy}
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        </Button>
        {align === 'left' ? reply : null}
      </div>
    </div>
  )
}

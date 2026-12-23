import { BotReplyDeliveryStatus } from './BotReplyDeliveryStatus'
import { useMessageEdit } from './message-edit'
import { messageSelectionFields } from '../forward-message/message-batch'
import { memo, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { ClientMessageId, MessageView } from '../../../../shared/conversations/chat-view'
import { ChatMessageDocuments } from '../conversations/files/ChatDocumentAttachments'
import {
  extractMessageImageAttachments,
  extractVoiceAttachments,
  hasMessageAttachments
} from '../../../../shared/conversations/chat-attachments'
import { VoiceMessageList } from '../voice/VoiceMessageBubble'
import { NativeChatMarkdown } from '../native-chat/markdown/NativeChatMarkdown'
import {
  NativeChatCodeBlock,
  NativeChatDeferredCodeBlock
} from '../native-chat/markdown/code/NativeChatCodeBlock'
import { COMPACT_CHAT_MARKDOWN_CLASS } from '../forward-message/compact-chat-markdown'
import {
  ForwardedMessageCard,
  type ForwardedAvatarDirectory
} from '../forward-message/ForwardedMessageCard'
import {
  parseForwardedMessage,
  type ForwardedAvatarDescriptor
} from '../forward-message/forwarded-message-model'
import { MessageQuoteHeader } from '../conversations/message-actions/ConversationQuotePreviewBar'
import { MessageSelectCheckbox } from '../conversations/message-actions/ConversationSelectionBar'
import {
  MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS,
  MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
  MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
} from '../conversations/message-actions/message-highlight-style'
import {
  MessageDiscussionLink,
  type AnchoredDiscussionInfo
} from '../conversations/message-actions/MessageDiscussionLink'
import { extractMessageQuote } from '../conversations/message-actions/message-quote-model'
import { ChatMessageAttachments } from './composer/ChatMessageAttachments'
import {
  ContactChatHoverActions,
  FailedSendMark,
  OutgoingFailedLine,
  renderHighlightedMessageBody
} from './ContactChatMessageMeta'
import type { ContactView } from './people-view-model'
import type { MentionLabelHint } from './message-mention-segments'
import { PersonAvatar } from './PersonAvatar'
import { sameMessageRowProps } from './contact-chat-message-row-props'

export { formatBotOwnerBadge } from './ContactChatMessageMeta'

// Shared peer/bot message row layout classes reused by `ChatBotWorkingRow` so avatar and header
// coordinates stay pixel-locked when a live `Working` row swaps to the final Bot reply.
export const CHAT_MESSAGE_ROW_CLASS = 'flex items-start gap-2.5'
export const CHAT_MESSAGE_AVATAR_SLOT_CLASS = 'w-6 shrink-0 pt-0.5'
export const CHAT_MESSAGE_COLUMN_CLASS = 'relative flex min-w-0 flex-1 flex-col items-start'
export const CHAT_MESSAGE_HEADER_CLASS = 'mb-1 flex items-center gap-1.5 px-0.5'
export const CHAT_MESSAGE_SENDER_NAME_CLASS =
  'truncate text-xs font-semibold leading-4 text-chat-foreground-strong'
export const CHAT_MESSAGE_BADGE_CLASS =
  'inline-flex shrink-0 items-center rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium leading-none text-muted-foreground'

function ContactChatMessageRowView({
  message,
  isOwn,
  isGroup = false,
  showHeader,
  person,
  senderBadge,
  customAvatar,
  senderAvatarDescriptor,
  forwardAvatarDirectory,
  mentionHints,
  highlighted = false,
  anchoredDiscussion = null,
  selectionMode = false,
  selected = false,
  virtualized = false,
  latest = false,
  onToggleSelect,
  onJumpToMessage,
  onOpenDiscussionThread,
  onRetry,
  onEdit,
  onDiscard,
  onReply
}: {
  message: MessageView
  isOwn: boolean
  isGroup?: boolean
  showHeader: boolean
  person: Pick<ContactView, 'name' | 'face'>
  /** Optional subtle tag next to sender name (e.g. "Bot" or owner label in groups). */
  senderBadge?: string | null
  /** Optional custom avatar element (e.g. BotAvatar for bot messages in unified groups). */
  customAvatar?: React.ReactNode
  /** Optional avatar metadata attached to the row for rich Forward-to capture. */
  senderAvatarDescriptor?: ForwardedAvatarDescriptor
  /** Optional local/synced bots & people directory for resolving forwarded source avatars. */
  forwardAvatarDirectory?: ForwardedAvatarDirectory
  /** Optional conversation member/bot display names for highlighting mentions without inline labels. */
  mentionHints?: readonly MentionLabelHint[]
  highlighted?: boolean
  anchoredDiscussion?: AnchoredDiscussionInfo | null
  selectionMode?: boolean
  selected?: boolean
  virtualized?: boolean
  latest?: boolean
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onRetry: (clientId: ClientMessageId) => void
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
  onReply?: (message: MessageView) => void
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const edit = useMessageEdit()
  const createdAtMs = Date.parse(message.createdAt)
  const timestamp = Number.isFinite(createdAtMs) ? createdAtMs : null
  const selectable = selectionMode && messageSelectionFields(message).selectable
  const selectionProps = selectable
    ? {
        onClickCapture: (event: React.MouseEvent) => {
          if (event.target instanceof Element && event.target.closest('a[data-people-link]')) {
            return
          }
          event.preventDefault()
          event.stopPropagation()
          onToggleSelect?.(message.clientId, event.shiftKey)
        }
      }
    : {}
  const rowProps = { ...selectionProps, 'data-message-transcript-tail': latest ? '' : undefined }
  const forwarded = parseForwardedMessage(message.body, message.metadata)
  const quote = extractMessageQuote(message.metadata)
  const imageAttachments = extractMessageImageAttachments(message.metadata)
  const voiceAttachments = extractVoiceAttachments(message.metadata)
  const documents = <ChatMessageDocuments message={message} disabled={selectionMode} />
  const renderBody = (text: string): React.ReactNode =>
    renderHighlightedMessageBody(
      text,
      message.mentions,
      mentionHints ?? [{ kind: 'person', label: person.name }]
    )
  const hasBody = message.body.trim().length > 0
  const resolvedSenderKind =
    senderAvatarDescriptor?.kind ?? (message.senderKind === 'bot' ? 'bot' : 'person')
  const resolvedSenderId =
    senderAvatarDescriptor?.id ??
    (message.senderKind === 'bot' ? (message.senderBotId ?? undefined) : message.senderId)
  const resolvedAvatarSeed =
    senderAvatarDescriptor?.seed ??
    (person.face.kind === 'generated' ? person.face.seed : undefined)
  const resolvedAvatarUrl =
    senderAvatarDescriptor?.url ??
    (person.face.kind === 'picture' && person.face.src.length <= 24_000
      ? person.face.src
      : undefined)

  const handleCopy = (): void => {
    void navigator.clipboard?.writeText(message.body).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  if (!isOwn) {
    return (
      <div
        data-voice-note-row={voiceAttachments.length ? '' : undefined}
        data-contact-message={message.clientId}
        data-message-author="peer"
        data-native-chat-message-id={message.clientId}
        data-native-chat-message-author={message.senderKind === 'bot' ? 'agent' : 'peer'}
        data-native-chat-sender-name={person.name}
        data-native-chat-sender-kind={resolvedSenderKind}
        data-native-chat-sender-id={resolvedSenderId}
        data-native-chat-sender-avatar-seed={resolvedAvatarSeed}
        data-native-chat-sender-avatar-url={resolvedAvatarUrl}
        data-native-chat-reply-unavailable=""
        data-message-highlighted={highlighted ? 'true' : undefined}
        data-message-selected={selectionMode && selected ? 'true' : undefined}
        {...rowProps}
        className={cn(
          'group/msg',
          CHAT_MESSAGE_ROW_CLASS,
          MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
          showHeader ? 'mt-4 first:mt-0' : 'mt-1',
          selectionMode && 'cursor-pointer select-none',
          highlighted && !selectionMode
            ? MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS
            : MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
        )}
      >
        {selectable ? <MessageSelectCheckbox selected={selected} /> : null}
        <div className={CHAT_MESSAGE_AVATAR_SLOT_CLASS}>
          {showHeader
            ? (customAvatar ?? (
                <PersonAvatar face={person.face} name={person.name} className="size-6 text-2xs" />
              ))
            : null}
        </div>
        <div className={CHAT_MESSAGE_COLUMN_CLASS}>
          {showHeader ? (
            <div className={CHAT_MESSAGE_HEADER_CLASS}>
              <span className={CHAT_MESSAGE_SENDER_NAME_CLASS}>{person.name}</span>
              {senderBadge ? <span className={CHAT_MESSAGE_BADGE_CLASS}>{senderBadge}</span> : null}
            </div>
          ) : null}
          <div
            data-message-bubble-wrapper=""
            className={cn(
              'flex min-w-0 flex-col items-start gap-1.5',
              message.senderKind === 'bot' || forwarded ? 'max-w-full' : 'max-w-[88%]'
            )}
          >
            {imageAttachments.length > 0 ? (
              <ChatMessageAttachments attachments={imageAttachments} align="left" />
            ) : null}
            {documents}
            <VoiceMessageList
              messageId={message.clientId}
              attachments={voiceAttachments}
              variant="peer"
              firstHeader={
                quote && !hasBody ? (
                  <MessageQuoteHeader quote={quote} onJumpToMessage={onJumpToMessage} />
                ) : undefined
              }
            />
            {forwarded ? (
              <ForwardedMessageCard
                forwarded={forwarded}
                variant="standalone-peer"
                directory={forwardAvatarDirectory}
                renderNote={renderBody}
              />
            ) : hasBody ? (
              message.senderKind === 'bot' ? (
                <div
                  data-bot-markdown-body=""
                  className="min-w-0 max-w-full select-text rounded-2xl bg-muted/65 px-3.5 py-2 text-sm leading-[1.45] break-words text-chat-foreground dark:bg-muted/40"
                >
                  {quote ? (
                    <MessageQuoteHeader quote={quote} onJumpToMessage={onJumpToMessage} />
                  ) : null}
                  <NativeChatMarkdown
                    content={message.body}
                    variant="document"
                    renderCodeBlock={
                      virtualized ? NativeChatCodeBlock : NativeChatDeferredCodeBlock
                    }
                    linkifyFilePaths
                    className={COMPACT_CHAT_MARKDOWN_CLASS}
                  />
                </div>
              ) : (
                <div className="min-w-0 max-w-full select-text rounded-2xl bg-muted/65 px-3.5 py-2 text-sm leading-[1.45] whitespace-pre-wrap break-words text-chat-foreground dark:bg-muted/40">
                  {quote ? (
                    <MessageQuoteHeader quote={quote} onJumpToMessage={onJumpToMessage} />
                  ) : null}
                  {renderBody(message.body)}
                </div>
              )
            ) : null}
          </div>
          {!selectionMode && anchoredDiscussion && onOpenDiscussionThread ? (
            <MessageDiscussionLink
              discussion={anchoredDiscussion}
              align="left"
              onOpenDiscussion={onOpenDiscussionThread}
            />
          ) : null}
          {!selectionMode ? (
            <ContactChatHoverActions
              align="left"
              message={message}
              timestamp={timestamp}
              copied={copied}
              onCopy={handleCopy}
              onReply={onReply}
            />
          ) : null}
          {!selectionMode ? <BotReplyDeliveryStatus message={message} align="left" /> : null}
        </div>
      </div>
    )
  }

  const isPending = message.state === 'queued' || message.state === 'sending'
  const isFailed = message.state === 'failed'
  const editable =
    isFailed &&
    hasBody &&
    !forwarded &&
    !message.localDocumentNames?.length &&
    !hasMessageAttachments(message.metadata)

  return (
    <div
      data-voice-note-row={voiceAttachments.length ? '' : undefined}
      data-contact-message={message.clientId}
      data-people-edit-target={edit?.target?.clientId === message.clientId ? '' : undefined}
      data-message-author="me"
      data-native-chat-message-id={message.clientId}
      data-native-chat-message-author="user"
      data-native-chat-sender-kind="person"
      data-native-chat-sender-id={message.senderId}
      data-native-chat-reply-unavailable=""
      data-message-state={message.state}
      data-message-highlighted={highlighted ? 'true' : undefined}
      data-message-selected={selectionMode && selected ? 'true' : undefined}
      {...rowProps}
      className={cn(
        'group/msg flex items-start',
        MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
        selectionMode ? 'cursor-pointer justify-between gap-2.5 select-none' : 'flex-col items-end',
        showHeader ? 'mt-4 first:mt-0' : 'mt-1',
        highlighted && !selectionMode
          ? MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS
          : MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
      )}
    >
      {selectable ? <MessageSelectCheckbox selected={selected} /> : null}
      <div
        className={cn(
          'relative flex min-w-0 flex-col items-end',
          selectionMode ? 'flex-1' : 'w-full'
        )}
      >
        <div
          data-message-bubble-wrapper=""
          className={cn(
            'flex min-w-0 items-center justify-end gap-1',
            forwarded ? 'max-w-full sm:max-w-[90%]' : 'max-w-[88%]'
          )}
        >
          {isFailed ? <FailedSendMark message={message} isGroup={isGroup} /> : null}
          <div
            className={cn(
              'flex min-w-0 max-w-full flex-col items-end gap-1.5',
              isPending && 'opacity-75'
            )}
          >
            {imageAttachments.length > 0 ? (
              <ChatMessageAttachments attachments={imageAttachments} align="right" />
            ) : null}
            {documents}
            <VoiceMessageList
              messageId={message.clientId}
              attachments={voiceAttachments}
              variant="own"
              firstHeader={
                quote && !hasBody ? (
                  <MessageQuoteHeader quote={quote} isOwn onJumpToMessage={onJumpToMessage} />
                ) : undefined
              }
            />
            {forwarded ? (
              <ForwardedMessageCard
                forwarded={forwarded}
                variant="standalone-own"
                directory={forwardAvatarDirectory}
                renderNote={renderBody}
              />
            ) : hasBody ? (
              <div className="min-w-0 max-w-full select-text rounded-2xl bg-chat-user-surface px-3.5 py-2 text-sm leading-[1.45] whitespace-pre-wrap break-words text-chat-foreground-strong">
                {quote ? (
                  <MessageQuoteHeader quote={quote} isOwn onJumpToMessage={onJumpToMessage} />
                ) : null}
                {renderBody(message.body)}
              </div>
            ) : null}
          </div>
        </div>
        {!selectionMode && anchoredDiscussion && onOpenDiscussionThread ? (
          <MessageDiscussionLink
            discussion={anchoredDiscussion}
            align="right"
            onOpenDiscussion={onOpenDiscussionThread}
          />
        ) : null}
        {!isFailed && !selectionMode ? (
          <ContactChatHoverActions
            align="right"
            message={message}
            timestamp={timestamp}
            copied={copied}
            onCopy={handleCopy}
            onReply={onReply}
          />
        ) : null}
        {!selectionMode ? <BotReplyDeliveryStatus message={message} /> : null}
        {isFailed && !selectionMode ? (
          <OutgoingFailedLine
            isGroup={isGroup}
            message={message}
            onRetry={onRetry}
            onEdit={editable ? onEdit : undefined}
            onDiscard={onDiscard}
          />
        ) : null}
      </div>
    </div>
  )
}

/** Re-renders only when its own message or presentation changes, not when another row does. */
export const ContactChatMessageRow = memo(ContactChatMessageRowView, sameMessageRowProps)

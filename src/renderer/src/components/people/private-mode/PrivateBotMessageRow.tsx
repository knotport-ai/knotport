import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import { botInitial } from '../../../../../shared/bots/bot-avatar-fallback'
import { BotAvatar, BotAvatarTile } from '../../bots/BotAvatar'
import { COMPACT_CHAT_MARKDOWN_CLASS } from '../../forward-message/compact-chat-markdown'
import { NativeChatDeferredCodeBlock } from '../../native-chat/markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '../../native-chat/markdown/NativeChatMarkdown'
import {
  CHAT_MESSAGE_BADGE_CLASS,
  CHAT_MESSAGE_COLUMN_CLASS,
  CHAT_MESSAGE_HEADER_CLASS,
  CHAT_MESSAGE_SENDER_NAME_CLASS,
  formatBotOwnerBadge
} from '../ContactChatMessageRow'
import { CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS, chatBubbleShapeClass } from '../chat-bubble-shape'
import { MessageQuoteHeader } from '../../conversations/message-actions/ConversationQuotePreviewBar'
import { MessageSelectCheckbox } from '../../conversations/message-actions/ConversationSelectionBar'
import {
  MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS,
  MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
  MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
} from '../../conversations/message-actions/message-highlight-style'
import {
  MessageDiscussionLink,
  type AnchoredDiscussionInfo
} from '../../conversations/message-actions/MessageDiscussionLink'
import type { MessageQuoteReference } from '../../conversations/message-actions/message-quote-model'
import { resolvePrivateBotAvatarSrc } from './PrivateModeTimelineParts'
import type { PrivateChatMessage } from './private-mode-types'

export function PrivateBotMessageRow({
  msg,
  peerName,
  localEndpointId,
  ownBots,
  showHeader,
  continuesGroup = false,
  quote,
  isHighlighted,
  anchoredDiscussion,
  selectionMode,
  isSelected,
  onSelectClick,
  onJumpToMessage,
  onOpenDiscussionThread
}: {
  msg: PrivateChatMessage
  peerName: string
  localEndpointId: string
  ownBots: readonly Bot[]
  showHeader: boolean
  continuesGroup?: boolean
  quote: MessageQuoteReference | null
  isHighlighted: boolean
  anchoredDiscussion: AnchoredDiscussionInfo | null
  selectionMode: boolean
  isSelected: boolean
  onSelectClick?: (event: React.MouseEvent) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const botId = msg.botMeta?.botId ?? 'bot'
  const localBot = ownBots.find((b) => b.id === botId)
  const botName = msg.botMeta?.botName ?? localBot?.name ?? 'Bot'
  const isOwnBot =
    msg.botMeta?.ownerEndpointId === localEndpointId ||
    msg.direction === 'outgoing' ||
    Boolean(localBot)
  const ownerBadge = formatBotOwnerBadge({ isOwnOwner: isOwnBot, ownerName: peerName, t })
  const avatarSrc = resolvePrivateBotAvatarSrc(msg.botMeta?.avatar, localBot, botId)

  return (
    <div
      data-private-message={msg.messageId}
      data-private-bot-message={botId}
      data-native-chat-message-id={msg.messageId}
      data-native-chat-message-author="agent"
      data-native-chat-sender-name={botName}
      data-native-chat-sender-kind="bot"
      data-native-chat-sender-id={botId}
      data-native-chat-reply-unavailable=""
      data-message-highlighted={isHighlighted ? 'true' : undefined}
      data-message-selected={selectionMode && isSelected ? 'true' : undefined}
      onClick={onSelectClick}
      className={cn(
        'group/msg flex items-start gap-2.5',
        MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
        showHeader ? 'mt-3 first:mt-0' : CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS,
        selectionMode && 'cursor-pointer select-none',
        isHighlighted ? MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS : MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
      )}
    >
      {selectionMode ? <MessageSelectCheckbox selected={isSelected} /> : null}
      <div data-message-sender-avatar="" className="w-6 shrink-0 pt-0.5">
        {showHeader ? (
          localBot ? (
            <BotAvatar bot={localBot} className="size-6 rounded-[17%] text-2xs" />
          ) : (
            <BotAvatarTile
              src={avatarSrc}
              fallback={botInitial(botName)}
              className="size-6 rounded-[17%] text-2xs"
            />
          )
        ) : null}
      </div>
      <div className={CHAT_MESSAGE_COLUMN_CLASS}>
        {showHeader ? (
          <div data-message-sender-header="" className={CHAT_MESSAGE_HEADER_CLASS}>
            <span className={CHAT_MESSAGE_SENDER_NAME_CLASS}>{botName}</span>
            <span className={CHAT_MESSAGE_BADGE_CLASS}>{ownerBadge}</span>
          </div>
        ) : null}
        <div
          data-bot-markdown-body=""
          className={cn(
            'min-w-0 max-w-full select-text bg-chat-peer-surface px-3.5 py-2 text-sm leading-[1.45] break-words text-chat-foreground',
            chatBubbleShapeClass('peer', { startsGroup: showHeader, continuesGroup }),
            msg.botMeta?.isError && 'border border-destructive/30 bg-destructive/5'
          )}
        >
          {quote ? <MessageQuoteHeader quote={quote} onJumpToMessage={onJumpToMessage} /> : null}
          <NativeChatMarkdown
            content={msg.body}
            variant="document"
            renderCodeBlock={NativeChatDeferredCodeBlock}
            linkifyFilePaths
            className={COMPACT_CHAT_MARKDOWN_CLASS}
          />
        </div>
        {!selectionMode && anchoredDiscussion && onOpenDiscussionThread ? (
          <MessageDiscussionLink
            discussion={anchoredDiscussion}
            align="left"
            onOpenDiscussion={onOpenDiscussionThread}
          />
        ) : null}
      </div>
    </div>
  )
}

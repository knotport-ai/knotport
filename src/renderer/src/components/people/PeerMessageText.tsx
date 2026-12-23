import { cn } from '@/lib/class-names'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { MessageQuoteHeader } from '../conversations/message-actions/ConversationQuotePreviewBar'
import type { MessageQuoteReference } from '../conversations/message-actions/message-quote-model'
import { COMPACT_CHAT_MARKDOWN_CLASS } from '../forward-message/compact-chat-markdown'
import { NativeChatMarkdown } from '../native-chat/markdown/NativeChatMarkdown'
import {
  NativeChatCodeBlock,
  NativeChatDeferredCodeBlock
} from '../native-chat/markdown/code/NativeChatCodeBlock'
import { MessageTextWithMeta } from './ContactChatMessageMeta'

/** The text bubble of someone else's message: Markdown from a bot, plain text from a person. */
export function PeerMessageText({
  message,
  quote,
  virtualized,
  renderBody,
  onJumpToMessage
}: {
  message: MessageView
  quote: MessageQuoteReference | null
  virtualized: boolean
  renderBody: (text: string) => React.ReactNode
  onJumpToMessage?: (messageId: string) => void
}): React.JSX.Element {
  const fromBot = message.senderKind === 'bot'
  return (
    <div
      data-bot-markdown-body={fromBot ? '' : undefined}
      className={cn(
        'min-w-0 max-w-full select-text rounded-2xl bg-chat-peer-surface px-3.5 py-2 text-sm leading-[1.45] break-words text-chat-foreground',
        !fromBot && 'whitespace-pre-wrap'
      )}
    >
      {quote ? <MessageQuoteHeader quote={quote} onJumpToMessage={onJumpToMessage} /> : null}
      <MessageTextWithMeta message={message} isOwn={false}>
        {fromBot ? (
          <NativeChatMarkdown
            content={message.body}
            variant="document"
            renderCodeBlock={virtualized ? NativeChatCodeBlock : NativeChatDeferredCodeBlock}
            linkifyFilePaths
            className={COMPACT_CHAT_MARKDOWN_CLASS}
          />
        ) : (
          renderBody(message.body)
        )}
      </MessageTextWithMeta>
    </div>
  )
}

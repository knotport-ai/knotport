import { cn } from '@/lib/class-names'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { COMPACT_CHAT_MARKDOWN_CLASS } from '../forward-message/compact-chat-markdown'
import { NativeChatMarkdown } from '../native-chat/markdown/NativeChatMarkdown'
import {
  NativeChatCodeBlock,
  NativeChatDeferredCodeBlock
} from '../native-chat/markdown/code/NativeChatCodeBlock'
import { ChatTextBubble } from './ChatTextBubble'
import { MessageTextWithMeta } from './ContactChatMessageMeta'

/** The text bubble of someone else's message: Markdown from a bot, plain text from a person. */
export function PeerMessageText({
  message,
  shape,
  quoteHeader,
  files,
  virtualized,
  renderBody
}: {
  message: MessageView
  /** Corner classes for the bubble's place in its author's run. */
  shape: string
  quoteHeader?: React.ReactNode
  /** The message's files, drawn under its words. */
  files?: React.ReactNode
  virtualized: boolean
  renderBody: (text: string) => React.ReactNode
}): React.JSX.Element {
  if (message.senderKind !== 'bot') {
    return (
      <ChatTextBubble side="peer" shape={shape} files={files}>
        {quoteHeader}
        <MessageTextWithMeta message={message} isOwn={false}>
          {renderBody(message.body)}
        </MessageTextWithMeta>
      </ChatTextBubble>
    )
  }
  return (
    <div
      data-bot-markdown-body=""
      className={cn(
        'min-w-0 max-w-full select-text bg-chat-peer-surface px-3.5 py-2 text-sm leading-[1.45] break-words text-chat-foreground',
        shape
      )}
    >
      {quoteHeader}
      <MessageTextWithMeta message={message} isOwn={false}>
        <NativeChatMarkdown
          content={message.body}
          variant="document"
          renderCodeBlock={virtualized ? NativeChatCodeBlock : NativeChatDeferredCodeBlock}
          linkifyFilePaths
          className={COMPACT_CHAT_MARKDOWN_CLASS}
        />
      </MessageTextWithMeta>
      {files}
    </div>
  )
}

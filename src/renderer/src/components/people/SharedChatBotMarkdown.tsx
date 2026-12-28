import { cn } from '@/lib/class-names'
import { COMPACT_CHAT_MARKDOWN_CLASS } from '../forward-message/compact-chat-markdown'
import { KpUiMessageScope } from '../native-chat/kp-ui/KpUiMessageScope'
import {
  KpUiDeferredReplyCodeBlock,
  KpUiReplyCodeBlock
} from '../native-chat/kp-ui/KpUiReplyCodeBlock'
import { NativeChatMarkdown } from '../native-chat/markdown/NativeChatMarkdown'

/**
 * A bubble is as wide as its words, and a visual block, which folds to the width it is given, asks
 * for none. This makes it ask for a reading width, up to what the chat's column has.
 */
const VISUAL_BLOCK_CLASS =
  '[&_[data-kp-ui-block]]:[contain-intrinsic-inline-size:48rem] [&_[data-kp-ui-block]_p]:my-0'

/**
 * A Bot's words in a chat other people share: a group, a person, or Private Mode. Its visual blocks
 * are drawn to be read, since what they ask is not one reader's to answer.
 */
export function SharedChatBotMarkdown({
  conversationId,
  messageId,
  content,
  deferHighlight = false
}: {
  conversationId: string
  messageId: string
  content: string
  /** Colour code only once it is on screen, for a transcript that is not windowed. */
  deferHighlight?: boolean
}): React.JSX.Element {
  const scopeId = `${conversationId}:${messageId}`
  return (
    // The blocks are found by line, so the scope and the Markdown must read the same text.
    <KpUiMessageScope key={scopeId} messageId={scopeId} content={content} readOnly>
      <NativeChatMarkdown
        content={content}
        variant="document"
        renderCodeBlock={deferHighlight ? KpUiDeferredReplyCodeBlock : KpUiReplyCodeBlock}
        linkifyFilePaths
        className={cn(COMPACT_CHAT_MARKDOWN_CLASS, VISUAL_BLOCK_CLASS)}
      />
    </KpUiMessageScope>
  )
}

import { NativeChatDeferredCodeBlock } from '@/components/native-chat/markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '@/components/native-chat/markdown/NativeChatMarkdown'
import { COMPACT_CHAT_MARKDOWN_CLASS } from './compact-chat-markdown'

/** A forwarded message's whole text, drawn like the chat's own replies. */
export function ForwardedMarkdown({ content }: { content: string }): React.JSX.Element {
  return (
    <NativeChatMarkdown
      content={content}
      variant="document"
      renderCodeBlock={NativeChatDeferredCodeBlock}
      linkifyFilePaths
      className={COMPACT_CHAT_MARKDOWN_CLASS}
    />
  )
}

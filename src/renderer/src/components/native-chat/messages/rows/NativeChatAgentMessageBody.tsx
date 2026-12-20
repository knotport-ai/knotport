import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'

/** Compact prose shared by expanded agent messages, handoffs and their replies. */
export function NativeChatAgentMessageBody({
  content,
  rowKey,
  findEntry,
  renderImages = false
}: {
  content: string
  rowKey?: string
  findEntry?: string
  renderImages?: boolean
}): React.JSX.Element {
  return (
    <NativeChatMarkdown
      rowKey={rowKey}
      data-native-chat-find-entry={findEntry}
      content={content}
      variant="activity"
      className="min-w-0 max-w-full text-xs leading-normal [overflow-wrap:anywhere]"
      renderCodeBlock={NativeChatCodeBlock}
      renderImages={renderImages}
    />
  )
}

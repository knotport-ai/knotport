import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'
import { cn } from '@/lib/class-names'

/** Bound reasoning height so expanded streaming output cannot grow the transcript indefinitely. */
export function NativeChatReasoningBody({
  markdown,
  rowKey,
  streaming = false,
  savedRevision,
  className
}: {
  markdown: string
  /** The reasoning block's disclosure key. */
  rowKey: string
  /** The block is still arriving. */
  streaming?: boolean
  /** The reasoning row's saved journal revision, while it streams. */
  savedRevision?: number
  className?: string
}): React.JSX.Element {
  return (
    <div
      data-native-chat-message-tone="faint"
      className={cn('scrollbar-sleek max-h-80 overflow-y-auto text-chat-process', className)}
    >
      {/* Reasoning steps on the reveal clock, so a slow-to-draw block backs off as replies do; it
          stays mounted as it ends, keeping a reader's selection. */}
      <NativeChatPacedMarkdown
        rowKey={rowKey}
        content={markdown}
        streaming={streaming}
        savedRevision={savedRevision}
        variant="document"
        className="text-sm"
        renderCodeBlock={NativeChatCodeBlock}
        linkifyFilePaths
      />
    </div>
  )
}

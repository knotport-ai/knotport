// An item's description or comment, drawn by chat's own Markdown so it reads and links as chat does.
import { memo } from 'react'
import { cn } from '@/lib/class-names'
import { NativeChatMarkdown } from '../../native-chat/markdown/NativeChatMarkdown'
import { NativeChatDeferredCodeBlock } from '../../native-chat/markdown/code/NativeChatCodeBlock'

/** An item text's size and line height, for words set beside it. */
export const BOT_ITEM_TEXT = 'text-[12.5px] leading-[1.45]'

// Chat spacing, tightened for item cards: no outer block margins, smaller gaps around code and headings.
const ITEM_DENSITY =
  'text-foreground [&>:first-child]:mt-0 [&>:last-child]:mb-0 [&_[data-native-chat-code-block]]:my-2 [&_:is(h1,h2,h3,h4,h5,h6)]:mt-2.5 [&_:is(h1,h2,h3,h4,h5,h6)]:mb-1'

// Memoized: the comment box and live item updates re-render the pane, never an unchanged text.
export const BotItemMarkdown = memo(function BotItemMarkdown({
  text,
  className
}: {
  text: string
  className?: string
}): React.JSX.Element {
  return (
    <NativeChatMarkdown
      content={text}
      variant="document"
      renderCodeBlock={NativeChatDeferredCodeBlock}
      linkifyFilePaths
      className={cn(BOT_ITEM_TEXT, ITEM_DENSITY, className)}
    />
  )
})

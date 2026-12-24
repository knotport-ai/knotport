import { cn } from '@/lib/class-names'
import {
  CHAT_BUBBLE_MEASURE_CLASS,
  CHAT_FILES_BUBBLE_MEASURE_CLASS,
  type ChatBubbleSide
} from './chat-bubble-shape'

/** A person's words in their bubble. The send flight finds it by `data-chat-bubble`. */
export function ChatTextBubble({
  side,
  shape,
  files,
  children
}: {
  side: ChatBubbleSide
  shape: string
  /** The message's files, drawn under its words. */
  files?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-chat-bubble={side}
      className={cn(
        'min-w-0 select-text px-3.5 py-2 text-sm leading-[1.45] whitespace-pre-wrap break-words',
        side === 'own'
          ? 'bg-chat-user-surface text-chat-foreground-strong'
          : 'bg-chat-peer-surface text-chat-foreground',
        files ? CHAT_FILES_BUBBLE_MEASURE_CLASS : CHAT_BUBBLE_MEASURE_CLASS,
        shape
      )}
    >
      {children}
      {files}
    </div>
  )
}

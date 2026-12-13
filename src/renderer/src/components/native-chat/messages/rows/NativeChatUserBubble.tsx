// The person's own message bubble, for their prompts and anything else they said in the chat.
import { cn } from '@/lib/class-names'

export function NativeChatUserBubble({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'min-w-0 max-w-[80%] rounded-2xl border-0 bg-chat-user-surface px-3.5 py-2 text-sm text-chat-foreground-strong',
        className
      )}
    >
      {children}
    </div>
  )
}

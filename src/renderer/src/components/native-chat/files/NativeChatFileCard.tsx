import type { MouseEvent, ReactNode } from 'react'
import { ChatAttachmentTypeIcon } from './ChatAttachmentTypeIcon'
import { cn } from '@/lib/class-names'

/** The card's single open target; its label starts the card's accessible name and its tooltip says where it goes. */
export type NativeChatFileCardAction = {
  label: string
  tooltip: string
  onOpen: (event: MouseEvent<HTMLButtonElement>) => void
}

/**
 * One file a turn changed, as a dense summary line: a file-type icon, its name, its directory and its counts;
 * clicking opens it. Without an action it is inert. A file a message carries is a `FileAttachment`.
 */
export function NativeChatFileCard({
  path,
  name,
  detail,
  meta,
  action
}: {
  path: string
  name: string
  /** The directory shown after the name in a row. */
  detail?: string
  meta?: ReactNode
  action: NativeChatFileCardAction | null
}): React.JSX.Element {
  const content = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center rounded bg-chat-code-surface">
        <ChatAttachmentTypeIcon name={path} className="size-3.5" />
      </span>
      {/* The directory gives way first, then the name; meta always stays whole. */}
      <span className="min-w-0 truncate font-mono text-chat-foreground">{name}</span>
      <span className="min-w-0 flex-1 truncate text-right font-mono">{detail}</span>
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">{meta}</span>
    </>
  )
  const className =
    'flex h-6 min-w-0 flex-1 items-center gap-2 rounded-md pr-2 pl-1.5 text-left text-xs text-chat-foreground-faint'
  if (!action) {
    return (
      <div className={className} aria-disabled title={path}>
        {content}
      </div>
    )
  }
  return (
    <button
      type="button"
      className={cn(
        className,
        'cursor-pointer hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      )}
      title={action.tooltip}
      onClick={action.onOpen}
    >
      {/* Named by its action plus what it shows (name, folder, counts, type), not by a raw path. */}
      <span className="sr-only">{`${action.label}: `}</span>
      {content}
    </button>
  )
}

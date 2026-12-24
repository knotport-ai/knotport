import { useRef, type ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import { useFileAttachmentFit } from './use-file-attachment-fit'

/** A message's files in the order they were sent: one column of cards, or lines of tiles under its words. */
export function FileAttachmentList({
  layout,
  fileCount,
  className,
  children
}: {
  layout: 'standalone' | 'embedded'
  fileCount: number
  className?: string
  children: ReactNode
}): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  useFileAttachmentFit(list, fileCount, layout === 'embedded')
  return (
    <div
      ref={list}
      data-file-attachment-list={layout}
      className={cn(
        'flex max-w-full min-w-0 gap-1.5',
        layout === 'standalone' ? 'flex-col' : 'flex-wrap whitespace-normal',
        className
      )}
    >
      {children}
    </div>
  )
}

/** The files waiting in a composer: two whole rows, then it scrolls. */
export function StagedFileList({
  fileCount,
  busy,
  children
}: {
  fileCount: number
  busy?: boolean
  children: ReactNode
}): React.JSX.Element {
  const list = useRef<HTMLUListElement>(null)
  useFileAttachmentFit(list, fileCount)
  return (
    <ul
      ref={list}
      data-staged-chat-documents=""
      aria-busy={busy}
      className="scrollbar-sleek scrollbar-sleek-persistent mb-2 flex max-h-[84px] flex-wrap items-center gap-1.5 overflow-y-auto pt-0.5"
    >
      {children}
    </ul>
  )
}

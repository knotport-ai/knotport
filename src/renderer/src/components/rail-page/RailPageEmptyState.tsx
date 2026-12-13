import type React from 'react'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/class-names'

/**
 * A rail page's empty, loading or error state: an icon, one S1 title, a muted reason and its actions, centered in
 * the page body without a card of its own. `busy` swaps the icon for a spinner while the page is loading.
 */
export function RailPageEmptyState({
  icon,
  title,
  detail,
  actions,
  busy = false,
  className
}: {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  actions?: React.ReactNode
  busy?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <div
      role="status"
      aria-busy={busy || undefined}
      data-rail-page-empty-state=""
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-1.5 px-6 py-10 text-center',
        className
      )}
    >
      {busy ? (
        <LoaderCircle aria-hidden className="mb-1 size-4 animate-spin text-muted-foreground" />
      ) : icon ? (
        <span aria-hidden className="mb-1 text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      ) : null}
      <p className="text-sm font-medium text-foreground">{title}</p>
      {detail ? <p className="max-w-sm text-xs text-muted-foreground">{detail}</p> : null}
      {actions ? (
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2">{actions}</div>
      ) : null}
    </div>
  )
}

import type React from 'react'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { EmptyState, type EmptyStateProps } from '@/components/ui/EmptyState'

export { EmptyState }
export type { EmptyStateProps }

/**
 * A rail page's empty, loading or error state: an icon, one S1 title, a muted reason and its
 * actions, centered in the page body without a card of its own. `busy` swaps the icon for a
 * spinner while the page is loading. Preserves the exact visual treatment for existing callers.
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
      data-rail-page-empty-state=""
      aria-busy={busy || undefined}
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
      <div role="status" className="flex flex-col items-center gap-1.5">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {detail ? <p className="max-w-sm text-xs text-muted-foreground">{detail}</p> : null}
      </div>
      {actions ? (
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2">{actions}</div>
      ) : null}
    </div>
  )
}

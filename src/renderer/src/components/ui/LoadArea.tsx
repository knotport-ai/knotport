import type React from 'react'
import { cn } from '@/lib/class-names'

export type LoadAreaStatus = 'loading' | 'ready' | 'failed'

/**
 * Holds a region's layout footprint steady across loading (area-shaped skeleton), failed
 * (EmptyState kind="failed"), and ready content without jumping the surrounding frame.
 */
export function LoadArea({
  status,
  skeleton,
  failed,
  children,
  loadingLabel,
  className
}: {
  status: LoadAreaStatus
  skeleton: React.ReactNode
  failed: React.ReactNode
  children: React.ReactNode
  loadingLabel?: string
  className?: string
}): React.JSX.Element {
  return (
    <div
      data-load-area={status}
      role={status === 'loading' && loadingLabel ? 'status' : undefined}
      aria-busy={status === 'loading' || undefined}
      aria-label={status === 'loading' ? loadingLabel : undefined}
      className={cn('flex min-h-0 flex-1 flex-col', className)}
    >
      {status === 'loading' ? skeleton : status === 'failed' ? failed : children}
    </div>
  )
}

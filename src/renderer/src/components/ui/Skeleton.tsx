import type React from 'react'
import { cn } from '@/lib/class-names'

/**
 * Shared skeleton bar primitive. Uses a neutral foreground alpha so it stays monochrome in Quiet
 * while reading clearly on light, warm sidebar, and dark surfaces. Static under reduced motion
 * and `data-reduce-effects`.
 */
export function Skeleton({
  className,
  style
}: {
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      data-skeleton=""
      style={style}
      className={cn(
        'animate-pulse rounded-md bg-foreground/[0.08] dark:bg-foreground/[0.11] motion-reduce:animate-none reduce-effects:animate-none',
        className
      )}
    />
  )
}

/**
 * Page-shaped rail page skeleton (header, toolbar, column bar, list rows) for lazy page chunks
 * and initial full-page reads.
 */
export function RailPageSkeleton({
  rows = 8,
  className
}: {
  rows?: number
  className?: string
}): React.JSX.Element {
  const widths = [62, 74, 48, 80, 56, 70, 64, 52]
  return (
    <div
      role="status"
      aria-busy="true"
      data-rail-page-skeleton=""
      className={cn('flex min-h-0 flex-1 flex-col bg-background', className)}
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/50 px-(--rail-page-gutter)">
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-12 rounded-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="size-7 rounded-md" />
          <Skeleton className="h-7 w-28 rounded-md" />
        </div>
      </div>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/50 px-(--rail-page-gutter)">
        <div className="flex items-center gap-1.5">
          <Skeleton className="h-6 w-20 rounded-md" />
          <Skeleton className="h-6 w-16 rounded-md" />
          <Skeleton className="h-6 w-20 rounded-md" />
        </div>
        <Skeleton className="h-7 w-52 rounded-md" />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_120px_140px_96px] gap-4 border-b border-border/40 px-(--rail-page-gutter) py-2.5">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-14" />
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-12" />
      </div>
      <div className="flex flex-1 flex-col divide-y divide-border/40 overflow-hidden px-(--rail-page-gutter)">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="grid grid-cols-[minmax(0,1fr)_120px_140px_96px] items-center gap-4 py-3.5"
          >
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5" style={{ width: `${widths[i % widths.length]}%` }} />
              <Skeleton className="h-3 w-2/5" />
            </div>
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-14" />
          </div>
        ))}
      </div>
    </div>
  )
}

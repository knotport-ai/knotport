import type React from 'react'
import { cn } from '@/lib/class-names'

export type SkeletonShape = 'bar' | 'sm' | 'md' | 'lg' | 'xl' | 'pill'

const SKELETON_SHAPE_CLASS: Record<SkeletonShape, string> = {
  bar: 'rounded-md',
  sm: 'rounded-[4px]',
  md: 'rounded-md',
  lg: 'rounded-lg',
  xl: 'rounded-xl',
  pill: 'rounded-full'
}

/**
 * Shared skeleton bar primitive. Uses a neutral foreground alpha so it stays monochrome in Quiet
 * while reading clearly on light, warm sidebar, and dark surfaces. Static under reduced motion
 * and `data-reduce-effects`.
 */
export function Skeleton({
  shape = 'bar',
  className,
  style
}: {
  shape?: SkeletonShape
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      data-skeleton=""
      style={style}
      className={cn(
        'animate-pulse bg-foreground/[0.08] dark:bg-foreground/[0.11] motion-reduce:animate-none reduce-effects:animate-none',
        SKELETON_SHAPE_CLASS[shape],
        className
      )}
    />
  )
}

const RAIL_PAGE_SKELETON_ROWS = [
  { id: 'r1', width: 62 },
  { id: 'r2', width: 74 },
  { id: 'r3', width: 48 },
  { id: 'r4', width: 80 },
  { id: 'r5', width: 56 },
  { id: 'r6', width: 70 },
  { id: 'r7', width: 64 },
  { id: 'r8', width: 52 }
] as const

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
          <Skeleton shape="pill" className="h-4 w-12" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="size-7" />
          <Skeleton className="h-7 w-28" />
        </div>
      </div>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/50 px-(--rail-page-gutter)">
        <div className="flex items-center gap-1.5">
          <Skeleton className="h-6 w-20" />
          <Skeleton className="h-6 w-16" />
          <Skeleton className="h-6 w-20" />
        </div>
        <Skeleton className="h-7 w-52" />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_120px_140px_96px] gap-4 border-b border-border/40 px-(--rail-page-gutter) py-2.5">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-14" />
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-12" />
      </div>
      <div className="flex flex-1 flex-col divide-y divide-border/40 overflow-hidden px-(--rail-page-gutter)">
        {RAIL_PAGE_SKELETON_ROWS.slice(0, rows).map((row) => (
          <div
            key={row.id}
            className="grid grid-cols-[minmax(0,1fr)_120px_140px_96px] items-center gap-4 py-3.5"
          >
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5" style={{ width: `${row.width}%` }} />
              <Skeleton className="h-3 w-2/5" />
            </div>
            <Skeleton shape="pill" className="h-5 w-16" />
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-14" />
          </div>
        ))}
      </div>
    </div>
  )
}

import * as React from 'react'
import { cn } from '@/lib/class-names'

export type SkeletonShape = 'text' | 'control' | 'panel' | 'card' | 'pill'

const SKELETON_SHAPE: Record<SkeletonShape, string> = {
  text: 'rounded',
  control: 'rounded-md',
  panel: 'rounded-lg',
  card: 'rounded-xl',
  pill: 'rounded-full'
}

/**
 * A quiet tinted bar standing in for text, a control, or a surface that is still loading; give it
 * that size. Uses neutral foreground alpha so it stays monochrome in Quiet and holds still under
 * reduced motion.
 */
export function Skeleton({
  shape = 'text',
  className,
  ...props
}: React.ComponentProps<'span'> & { shape?: SkeletonShape }): React.JSX.Element {
  return (
    <span
      data-slot="skeleton"
      aria-hidden="true"
      className={cn(
        'block animate-pulse bg-foreground/8 motion-reduce:animate-none',
        SKELETON_SHAPE[shape],
        className
      )}
      {...props}
    />
  )
}

/** A bar centred in one line of the surrounding text, so the line keeps its real height. */
export function SkeletonLine({
  width,
  className
}: {
  width: number
  className?: string
}): React.JSX.Element {
  return (
    <span className={cn('flex h-[1lh] max-w-full items-center', className)}>
      <Skeleton className="h-[0.75em] max-w-full" style={{ width }} />
    </span>
  )
}

/**
 * Known words that may still change once the answer is in, drawn as bars. They wrap as the words do, so
 * the lines below stay put in every language and at every width.
 */
export function SkeletonText({ children }: { children: string }): React.JSX.Element {
  return (
    <span aria-hidden data-slot="skeleton-text">
      <span className="animate-pulse rounded bg-foreground/8 box-decoration-clone text-transparent select-none motion-reduce:animate-none">
        {children}
      </span>
    </span>
  )
}

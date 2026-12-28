import * as React from 'react'
import { cn } from '@/lib/class-names'

const SHAPE = { text: 'rounded', control: 'rounded-md', panel: 'rounded-lg' }

/** A quiet tinted bar standing in for text or a control that is still loading; give it that size. */
export function Skeleton({
  shape = 'text',
  className,
  ...props
}: React.ComponentProps<'span'> & { shape?: keyof typeof SHAPE }): React.JSX.Element {
  return (
    <span
      data-slot="skeleton"
      aria-hidden
      className={cn(
        'block animate-pulse bg-foreground/8 motion-reduce:animate-none',
        SHAPE[shape],
        className
      )}
      {...props}
    />
  )
}

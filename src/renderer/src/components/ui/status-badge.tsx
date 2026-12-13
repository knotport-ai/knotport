import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/class-names'

export type StatusBadgeTone = 'success' | 'warning' | 'error' | 'neutral'

const statusBadgeVariants = cva(
  'inline-flex w-fit min-w-0 shrink-0 items-center whitespace-nowrap font-medium text-muted-foreground',
  {
    variants: {
      variant: {
        /** A state: a 6px dot in a muted semantic color, then quiet 11.5px text. */
        dot: 'gap-1.5 text-settings-detail',
        /** A neutral label such as Optional or Beta: text alone on a subtle fill. */
        tag: 'rounded-full bg-status-tag px-1.5 py-px text-settings-badge'
      }
    },
    defaultVariants: { variant: 'dot' }
  }
)

// Muted semantic dots; color carries meaning only for success, warning and error.
const DOT_TONE_CLASS: Record<StatusBadgeTone, string> = {
  success: 'bg-status-dot-success',
  warning: 'bg-status-dot-warning',
  error: 'bg-status-dot-error',
  neutral: 'bg-status-dot-neutral'
}

/**
 * The one status badge: no border, tint or glow. `busy` pulses the dot only while something is
 * actually in progress (checking, installing), and still under reduced motion.
 */
function StatusBadge({
  className,
  variant = 'dot',
  tone = 'neutral',
  busy = false,
  children,
  ...props
}: React.ComponentProps<'span'> &
  VariantProps<typeof statusBadgeVariants> & { tone?: StatusBadgeTone; busy?: boolean }) {
  return (
    <span
      data-slot="status-badge"
      data-tone={variant === 'dot' ? tone : undefined}
      className={cn(statusBadgeVariants({ variant }), className)}
      {...props}
    >
      {variant === 'dot' ? (
        <span
          aria-hidden
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            DOT_TONE_CLASS[tone],
            busy && 'motion-safe:animate-pulse'
          )}
        />
      ) : null}
      {children}
    </span>
  )
}

export { StatusBadge, statusBadgeVariants }

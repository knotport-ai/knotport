import type { ComponentProps, ReactNode } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/class-names'

// Keep the CSS class separate from the user-facing error copy picked up by localization.
const errorInk = 'text-badge-error'

export const statusInk = {
  neutral: 'text-badge-neutral',
  success: 'text-badge-success',
  warning: 'text-badge-warning',
  error: errorInk,
  merged: 'text-badge-merged',
  info: 'text-badge-info',
  progress: 'text-badge-neutral'
}

export type StatusBadgeTone = keyof typeof statusInk

const dotColor: Record<StatusBadgeTone, string> = {
  neutral: 'bg-status-dot-neutral',
  success: 'bg-status-dot-success',
  warning: 'bg-status-dot-warning',
  error: 'bg-status-dot-error',
  merged: 'bg-current',
  info: 'bg-current',
  // Work under way: the theme accent with a soft halo.
  progress:
    'bg-(--app-icon-accent) shadow-[0_0_0_3px_color-mix(in_srgb,var(--app-icon-accent)_28%,transparent)]'
}

/** The dot alone, for rows that set their own label beside it. */
export function statusDotClass(tone: StatusBadgeTone): string {
  return cn('rounded-full', statusInk[tone], dotColor[tone])
}

/** Buttons can use the same presentation without nesting another interactive element. */
export const statusBadgeVariants = cva(
  'inline-flex w-fit min-w-0 shrink-0 items-center gap-1 whitespace-nowrap font-medium tabular-nums',
  {
    variants: {
      tone: statusInk,
      variant: {
        wash: 'rounded-[7px] bg-status-wash px-1.5 py-px text-2xs leading-4',
        dot: 'gap-1.5 text-settings-detail',
        tag: 'rounded-[6px] bg-status-wash px-1.5 py-px text-settings-badge'
      },
      compact: { true: 'gap-1 text-3xs leading-[14px] [&_svg]:size-2.5' },
      wrap: { true: 'shrink whitespace-normal [overflow-wrap:anywhere]' }
    },
    compoundVariants: [
      // Room for the progress dot's halo.
      { variant: 'dot', tone: 'progress', class: 'gap-2.5 pl-[3px]' }
    ],
    defaultVariants: { variant: 'dot', tone: 'neutral' }
  }
)

export function StatusBadge({
  className,
  variant = 'dot',
  tone = 'neutral',
  compact,
  wrap,
  busy = false,
  icon,
  children,
  ...props
}: ComponentProps<'span'> &
  VariantProps<typeof statusBadgeVariants> & {
    busy?: boolean
    icon?: ReactNode
  }) {
  return (
    <span
      data-slot="status-badge"
      data-variant={variant}
      data-tone={tone}
      aria-busy={busy || undefined}
      className={cn(statusBadgeVariants({ variant, tone, compact, wrap }), className)}
      {...props}
    >
      {icon || variant === 'dot' ? (
        <span
          aria-hidden
          className={cn(
            'inline-flex shrink-0',
            !icon && ['size-1.5 rounded-full', dotColor[tone ?? 'neutral']]
          )}
        >
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  )
}

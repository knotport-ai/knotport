import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import * as Slot from 'radix-ui/slot'

import { cn } from '@/lib/class-names'
import { LazyTooltip } from './lazy-tooltip'
import { statusBadgeVariants, statusInk } from './status-badge'
import { TooltipContent } from './tooltip'

const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground [a&]:hover:bg-primary/90',
        secondary: 'bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90',
        dot: 'bg-status-wash text-badge-neutral',
        destructive: [statusInk.error, 'bg-status-wash [a&]:hover:bg-status-wash-hover'],
        // Keep the public variant names while legacy callers move to semantic statuses.
        outline: 'bg-status-wash text-badge-neutral [a&]:hover:bg-status-wash-hover',
        compactOutline:
          'bg-status-wash text-2xs text-badge-neutral [a&]:hover:bg-status-wash-hover',
        compactMuted: 'bg-status-wash text-2xs text-badge-neutral',
        compactDestructive: [statusInk.error, 'bg-status-wash text-2xs'],
        compactSubtle: 'bg-status-wash text-2xs text-badge-neutral',
        // A bot row's role tag; in a narrow sidebar row only its icon shows, so it tightens to fit.
        sidebarRole:
          'h-4 min-w-0 shrink bg-status-wash px-1.5 py-0 text-3xs text-badge-neutral @max-[227px]/bot-row:px-1',
        ghost: '[a&]:hover:bg-accent [a&]:hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 [a&]:hover:underline',
        hostContext:
          'h-4 rounded bg-[var(--host-badge,var(--accent))] px-1.5 py-0 text-[10px] leading-3.5 text-[var(--host-badge-foreground,var(--badge-neutral))]',
        referenceLabel: 'h-3.5 bg-status-wash px-1 py-0 text-3xs font-normal text-badge-neutral',
        paneLabel: 'h-4 bg-status-wash px-1.5 py-0 align-[1px] text-3xs font-medium',
        warning: 'bg-status-wash text-badge-warning',
        promptPill:
          'max-w-full bg-status-wash px-1.5 py-0 align-baseline text-badge-neutral data-[selected=true]:bg-primary data-[selected=true]:text-primary-foreground data-[muted=true]:opacity-70',
        // A bot picked under `@` in a composer: the mention wash and ink every chat mention wears.
        mentionPill:
          'max-w-full bg-chat-mention-surface px-1.5 py-0 align-baseline text-chat-mention-ink data-[selected=true]:bg-theme-accent-fill data-[selected=true]:text-theme-accent-foreground data-[muted=true]:opacity-70',
        chatSender:
          'h-5 max-w-full bg-status-wash px-2 text-2xs font-normal text-badge-neutral [button&]:cursor-pointer [button&]:hover:bg-status-wash-hover',
        chatContextSender:
          'h-5 max-w-full bg-status-wash px-2 text-2xs font-normal text-badge-neutral'
      }
    },
    defaultVariants: {
      variant: 'default'
    }
  }
)

function Badge({
  className,
  variant = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span'

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

/**
 * The "+N" after the first few tags. It names the tags it folds away in a tooltip and to screen
 * readers, so none of them is lost. A focusable one is a keyboard stop of its own; inside a row
 * or card that is itself the control, keep it out of the tab order and let the row open the full
 * list. `tag` matches StatusBadge's tag look for rows whose tags use it.
 */
function BadgeOverflow({
  hidden,
  variant = 'compactMuted',
  focusable = true
}: {
  hidden: readonly string[]
  variant?: VariantProps<typeof badgeVariants>['variant'] | 'tag'
  focusable?: boolean
}) {
  if (hidden.length === 0) {
    return null
  }
  const names = hidden.join(', ')
  const look =
    variant === 'tag'
      ? statusBadgeVariants({ variant: 'tag', tone: 'neutral' })
      : badgeVariants({ variant })
  const content = (
    <>
      <span className="tabular-nums">+{hidden.length}</span>
      <span className="sr-only">: {names}</span>
    </>
  )
  return (
    <LazyTooltip content={<TooltipContent wrap="normal">{names}</TooltipContent>}>
      {focusable ? (
        <button type="button" data-slot="badge-overflow" className={cn(look, 'cursor-default')}>
          {content}
        </button>
      ) : (
        <span data-slot="badge-overflow" className={look}>
          {content}
        </span>
      )}
    </LazyTooltip>
  )
}

export { Badge, BadgeOverflow, badgeVariants }

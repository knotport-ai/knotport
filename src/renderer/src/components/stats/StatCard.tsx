import type React from 'react'
import { cn } from '@/lib/class-names'

/**
 * A strip of figures set straight on the page. Each figure draws the hairline to its left inside the
 * gap; the strip clips the first column's, so the rules follow any column count or wrap.
 */
export function StatGrid({
  className,
  children,
  ...props
}: React.ComponentProps<'div'>): React.JSX.Element {
  return (
    <div {...props} className={cn('grid grid-cols-2 gap-x-10 gap-y-5 overflow-x-clip', className)}>
      {children}
    </div>
  )
}

type StatCardProps = Omit<React.ComponentProps<'div'>, 'children'> & {
  label: string
  /** Text, or `SkeletonText` of a likely figure while it is read. */
  value: React.ReactNode
  /** A smaller second figure on the same line, e.g. the turns inside those sessions. */
  detail?: string
  /** `lead` is the page's headline strip. */
  size?: 'default' | 'lead'
  /** A small glyph before the label. */
  icon?: React.ReactNode
}

export function StatCard({
  label,
  value,
  detail,
  size = 'default',
  icon,
  className,
  ...props
}: StatCardProps): React.JSX.Element {
  return (
    <div
      {...props}
      className={cn(
        'relative min-w-0 before:absolute before:inset-y-0.5 before:-left-5 before:w-px before:bg-settings-divider',
        className
      )}
    >
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <span
          data-settings-stat-value=""
          className={cn(
            'font-semibold whitespace-nowrap tabular-nums text-foreground',
            size === 'lead' ? 'text-settings-metric-lead' : 'text-settings-metric'
          )}
        >
          {value}
        </span>
        {detail ? (
          <span className="text-settings-body whitespace-nowrap tabular-nums text-muted-foreground">
            {detail}
          </span>
        ) : null}
      </p>
      <p className="mt-1 text-settings-detail text-muted-foreground">
        {icon ? (
          <span className="inline-flex max-w-full items-center gap-1">
            {icon}
            {label}
          </span>
        ) : (
          label
        )}
      </p>
    </div>
  )
}

/** A titled block of figures or rows; `note` sits quietly at the end of the title line. */
export function StatsBlock({
  title,
  note,
  className,
  children
}: {
  title: React.ReactNode
  note?: React.ReactNode
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className={cn('min-w-0', className)}>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <h3 className="text-settings-heading font-semibold text-foreground">{title}</h3>
        {note ? (
          <p className="min-w-0 text-settings-detail tabular-nums text-muted-foreground">{note}</p>
        ) : null}
      </div>
      {children}
    </section>
  )
}

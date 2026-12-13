import { cn } from '@/lib/class-names'

/** One card of stat cells split by hairlines; set the column count with `className`. */
export function StatGrid({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    // The 1px gap shows the border color between cells, so the rules follow any column count.
    <div
      className={cn(
        'grid gap-px overflow-hidden rounded-settings-group border border-border bg-border',
        className
      )}
    >
      {children}
    </div>
  )
}

type StatCardProps = {
  label: string
  value: string
}

export function StatCard({ label, value }: StatCardProps): React.JSX.Element {
  return (
    <div className="min-w-0 bg-settings-surface px-[11px] py-[9px]">
      <p
        data-settings-stat-value=""
        className="break-words text-settings-stat font-semibold tabular-nums text-foreground"
      >
        {value}
      </p>
      <p className="mt-0.5 text-settings-caption text-muted-foreground">{label}</p>
    </div>
  )
}

import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/class-names'

type PluginCatalogEmptyStateProps = {
  icon: LucideIcon
  title: string
  description?: string
  action?: React.ReactNode
  className?: string
  tone?: 'default' | 'destructive'
}

export function PluginCatalogEmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
  tone = 'default'
}: PluginCatalogEmptyStateProps): React.JSX.Element {
  const destructive = tone === 'destructive'
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl px-6 py-12 text-center',
        destructive ? 'bg-destructive/5' : 'bg-surface-inner',
        className
      )}
    >
      <div
        className={cn(
          'mb-4 flex size-12 items-center justify-center rounded-2xl',
          destructive
            ? 'bg-destructive/10 text-destructive'
            : 'bg-surface-raised text-badge-neutral'
        )}
      >
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <h4
        className={cn(
          'text-sm font-semibold tracking-tight',
          destructive ? 'text-destructive' : 'text-foreground'
        )}
      >
        {title}
      </h4>
      {description ? (
        <p
          className={cn(
            'mt-1.5 max-w-sm text-[13px] leading-5',
            destructive ? 'text-destructive/90' : 'text-muted-foreground'
          )}
        >
          {description}
        </p>
      ) : null}
      {action ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div>
      ) : null}
    </div>
  )
}

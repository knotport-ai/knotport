import React from 'react'
import { Hourglass, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function EmptyStateRetryIcon({ busy }: { busy?: boolean }): React.JSX.Element {
  if (!busy) {
    return <RotateCw aria-hidden className="size-3.5" />
  }
  return (
    <>
      <span
        aria-hidden
        className="empty-state-retry-spinning inline-flex shrink-0 motion-reduce:hidden"
      >
        <RotateCw className="size-3.5" />
      </span>
      <Hourglass aria-hidden className="size-3.5 motion-safe:hidden" />
    </>
  )
}

/** Shared retry button ("Try again") with turning reload icon (hourglass under reduced motion). */
export function EmptyStateRetryButton({
  busy,
  onClick,
  variant = 'secondary-pill',
  size = 'sm',
  label,
  className
}: {
  busy?: boolean
  onClick?: () => void
  variant?: 'default' | 'secondary-pill' | 'ghost' | 'link-quiet' | 'outline'
  size?: 'sm' | 'xs' | 'inlineText'
  label?: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={onClick}
      className={className}
    >
      <EmptyStateRetryIcon busy={busy} />
      <span>{label ?? t('emptyState.retry', 'Try again')}</span>
    </Button>
  )
}

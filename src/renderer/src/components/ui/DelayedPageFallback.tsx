import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Skeleton } from './skeleton'

const DEFAULT_FALLBACK_DELAY_MS = 180

/**
 * Neutral delayed page-shaped fallback for lazy route chunks: stays invisible for `delayMs` so
 * cached/fast chunks never flash, then shows a quiet page surface that does not clash with
 * page-specific list or landing layouts.
 */
export function DelayedPageFallback({
  delayMs = DEFAULT_FALLBACK_DELAY_MS,
  label,
  className
}: {
  delayMs?: number
  label?: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [visible, setVisible] = useState(delayMs <= 0)

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true)
      return
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs)
    return () => window.clearTimeout(timer)
  }, [delayMs])

  return (
    <div
      role={visible ? 'status' : undefined}
      aria-busy={visible || undefined}
      aria-label={visible ? (label ?? t('emptyState.loadingPage', 'Loading page')) : undefined}
      data-delayed-page-fallback=""
      className={cn('flex min-h-0 flex-1 flex-col bg-background', className)}
    >
      {visible ? (
        <div className="flex min-h-0 flex-1 flex-col px-[var(--rail-page-gutter,24px)] py-5">
          <div className="flex h-8 shrink-0 items-center justify-between">
            <Skeleton className="h-4 w-32" />
            <Skeleton shape="control" className="h-7 w-24" />
          </div>
          <div className="mt-6 flex flex-col gap-3">
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3.5 w-1/2" />
          </div>
        </div>
      ) : null}
    </div>
  )
}

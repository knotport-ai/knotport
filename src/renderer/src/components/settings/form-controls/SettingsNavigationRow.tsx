import type React from 'react'
import { ChevronRight } from 'lucide-react'
import { Skeleton } from '../../ui/skeleton'
import { cn } from '@/lib/class-names'
import { useSettingsSurface } from '../section-layout/settings-surface'

type SettingsNavigationRowProps = {
  icon?: React.ReactNode
  title: string
  description?: string
  /** What the page is set to. Pass it even while unknown: a declared value keeps its place. */
  value?: string
  /** The value is on its way, so its place shows a quiet bar. */
  valueLoading?: boolean
  onClick: () => void
}

export function SettingsNavigationRow(props: SettingsNavigationRowProps): React.JSX.Element {
  const { icon, title, description, value, valueLoading = false, onClick } = props
  const openSurface = useSettingsSurface() === 'open'
  const hasValueSlot = 'value' in props || valueLoading
  return (
    <button
      type="button"
      data-settings-row=""
      data-settings-row-hover=""
      aria-busy={valueLoading || undefined}
      onClick={onClick}
      // The ::after bleeds over the card's px-3 inset as the hit area, fill and focus ring, so the
      // edges stay clickable and the divider stays inset; main.css rounds it.
      className="relative isolate flex w-full items-center gap-3 py-3 text-left outline-none after:absolute after:-inset-x-3 after:-top-px after:bottom-0 after:-z-10 after:transition-colors hover:after:bg-settings-row-hover focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
    >
      {icon ? (
        <span
          className={cn(
            'flex shrink-0 items-center justify-center text-muted-foreground',
            openSurface ? 'size-4 self-start pt-1' : 'size-8 rounded-lg bg-settings-control'
          )}
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        {description ? (
          <span className="mt-0.5 block text-settings-detail text-muted-foreground select-text">
            {description}
          </span>
        ) : null}
      </span>
      <span
        data-settings-row-value={hasValueSlot ? '' : undefined}
        className={cn(
          'flex max-w-[45%] items-center justify-end gap-1.5 text-settings-detail text-muted-foreground',
          // Wide enough for the usual values, so one that arrives or changes never re-wraps the text beside it.
          hasValueSlot ? 'min-w-[min(12rem,45%)]' : 'min-w-0'
        )}
      >
        {valueLoading ? (
          <span className="flex h-lh items-center">
            <Skeleton className="h-3 w-20" />
          </span>
        ) : value ? (
          <span className="truncate" title={value}>
            {value}
          </span>
        ) : null}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" />
      </span>
    </button>
  )
}

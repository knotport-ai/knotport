import type React from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useSettingsSurface } from '../section-layout/settings-surface'

export function SettingsNavigationRow({
  icon,
  title,
  description,
  value,
  onClick
}: {
  icon?: React.ReactNode
  title: string
  description?: string
  value?: string
  onClick: () => void
}): React.JSX.Element {
  const openSurface = useSettingsSurface() === 'open'
  return (
    <button
      type="button"
      data-settings-row=""
      data-settings-row-hover=""
      onClick={onClick}
      // The ::after bleeds over the card's px-3 inset as the hit area, fill and focus ring, so the
      // edges stay clickable, the card's rounded clip shapes them, and the divider stays inset.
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
      <span className="flex min-w-0 max-w-[45%] items-center gap-1.5 text-settings-detail text-muted-foreground">
        {value ? (
          <span className="wrap-anywhere" title={value}>
            {value}
          </span>
        ) : null}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" />
      </span>
    </button>
  )
}

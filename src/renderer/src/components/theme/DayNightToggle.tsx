import { useId } from 'react'
import type { ReactNode } from 'react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useSettingsDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { applyDocumentTheme } from '@/app-shell/appearance/document-theme'
import { resolvePaintedTheme } from '@/app-shell/appearance/terminal-app-theme'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { cn } from '@/lib/class-names'
import { STATUS_POPOVER_ROW_TITLE } from '@/components/status-bar/popover/status-popover-parts'

const RAY_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315]

/** The drawing alone; whatever holds it carries the role and the state. */
function DayNightArt({ dark }: { dark: boolean }): React.JSX.Element {
  const maskId = `${useId()}eclipse`
  return (
    <span className="day-night-toggle" data-night={dark ? '' : undefined}>
      <svg aria-hidden viewBox="0 0 52 26" className="size-full">
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="26" height="26">
          <rect width="26" height="26" className="day-night-mask-show" />
          <circle className="day-night-eclipse" cx="16.6" cy="10.6" r="5.8" />
        </mask>
        <rect className="day-night-track" width="52" height="26" rx="13" />
        <g className="day-night-stars">
          <circle cx="11" cy="9" r="1.1" />
          <circle cx="18.5" cy="13.5" r="0.8" />
          <circle cx="12.5" cy="17.5" r="0.7" />
        </g>
        <g className="day-night-orb">
          <g className="day-night-rays">
            {RAY_ANGLES.map((angle) => (
              <line
                key={angle}
                x1="13"
                y1="3.7"
                x2="13"
                y2="4.7"
                transform={`rotate(${angle} 13 13)`}
              />
            ))}
          </g>
          <circle className="day-night-disc" cx="13" cy="13" r="6" mask={`url(#${maskId})`} />
        </g>
      </svg>
    </span>
  )
}

/** Light or Dark, chosen outright; from System it picks the other of the two. */
function useDayNight(): { dark: boolean; toggle: () => void } {
  const dark = useSettingsDarkTheme()
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  return {
    dark,
    toggle: () => {
      const theme = dark ? 'light' : 'dark'
      void updateSettings({ theme })
      // Paint now rather than after the setting is saved.
      applyDocumentTheme(resolvePaintedTheme(settings, theme))
    }
  }
}

export function DayNightToggle(): React.JSX.Element {
  const t = useTranslate()
  const { dark, toggle } = useDayNight()
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={t('theme.darkMode', 'Dark mode')}
      onClick={toggle}
      className="shrink-0 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <DayNightArt dark={dark} />
    </button>
  )
}

/** The same toggle as a whole menu row. The menu stays open, so the switch can be seen and undone. */
export function DayNightMenuItem({
  icon,
  tall = false
}: {
  icon?: ReactNode
  /** As tall as the two-line rows it sits among, with their name style. */
  tall?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { dark, toggle } = useDayNight()
  return (
    <DropdownMenuItem
      variant={tall ? 'status-two-line' : 'status-row'}
      role="menuitemcheckbox"
      aria-checked={dark}
      data-day-night-toggle=""
      onSelect={(event) => {
        event.preventDefault()
        toggle()
      }}
    >
      <span className={cn('flex min-w-0 flex-1 items-center', tall ? 'gap-2.5' : 'gap-2')}>
        {icon}
        <span className={tall ? STATUS_POPOVER_ROW_TITLE : 'truncate'}>
          {t('theme.darkMode', 'Dark mode')}
        </span>
      </span>
      <DayNightArt dark={dark} />
    </DropdownMenuItem>
  )
}

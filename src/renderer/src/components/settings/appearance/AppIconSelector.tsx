import { useId } from 'react'
import type React from 'react'
import { Check } from 'lucide-react'
import {
  APP_ICON_OPTIONS,
  type AppIconId
} from '../../../../../shared/app-lifecycle/identity/app-icon'
import { useTranslate } from '@/i18n/use-translate'
import { useSettingsDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { getBuiltInAppIconUrl } from './app-icon-urls'

type AppIconSelectorProps = {
  value: AppIconId
  onChange: (value: AppIconId) => void
}

export function AppIconSelector({ value, onChange }: AppIconSelectorProps): React.JSX.Element {
  const t = useTranslate()
  const isDark = useSettingsDarkTheme()
  const group = useId()

  return (
    <div
      role="radiogroup"
      aria-label={t('auto.components.settings.AppearancePane.907888cd09', 'App icon')}
      className="mx-auto grid w-full max-w-[520px] grid-cols-6 gap-1"
    >
      {APP_ICON_OPTIONS.map(({ id, label }) => (
        // Why data-app-icon: main.css gives the option its own icon's accent, so each ring and check
        // previews the accent that choosing it paints, not the current one.
        <label
          key={id}
          data-app-icon={id}
          className="relative flex min-w-0 cursor-pointer flex-col items-center gap-1.5 text-center text-[11px] leading-4 font-medium [overflow-wrap:anywhere]"
        >
          <input
            type="radio"
            name={group}
            value={id}
            checked={value === id}
            onChange={() => onChange(id)}
            className="peer sr-only"
          />
          <span className="relative size-12 rounded-[24%] hover:ring-2 hover:ring-muted-foreground/50 peer-checked:ring-2 peer-checked:ring-(--app-icon-accent-light) dark:peer-checked:ring-(--app-icon-accent-dark) peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-foreground">
            <img alt="" src={getBuiltInAppIconUrl(id, isDark)} className="aspect-square w-full" />
            {value === id ? (
              <span
                aria-hidden="true"
                className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-(--app-icon-accent-light) text-(--app-icon-accent-foreground) dark:bg-(--app-icon-accent-dark)"
              >
                <Check className="size-2.5" strokeWidth={3} />
              </span>
            ) : null}
          </span>
          {t(`settings.appearance.appIcon.${id}`, label)}
        </label>
      ))}
    </div>
  )
}

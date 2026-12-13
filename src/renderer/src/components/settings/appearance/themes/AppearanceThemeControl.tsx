import type React from 'react'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { SettingsSegmentedControl } from '../../form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'

type BuiltInTheme = GlobalSettings['theme']

/** System, Dark or Light color mode selector. */
export function AppearanceThemeControl({
  label,
  settings,
  updateSettings,
  applyTheme
}: {
  label: string
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  applyTheme: (theme: BuiltInTheme) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsSegmentedControl
      ariaLabel={label}
      value={settings.theme}
      onChange={(theme) => {
        updateSettings({ theme })
        applyTheme(theme)
      }}
      options={[
        {
          value: 'system',
          label: t('auto.components.settings.AppearancePane.fb0e0b4453', 'System')
        },
        {
          value: 'dark',
          label: t('auto.components.settings.AppearancePane.7d26ccabe8', 'Dark')
        },
        {
          value: 'light',
          label: t('auto.components.settings.AppearancePane.fd89b5487c', 'Light')
        }
      ]}
    />
  )
}

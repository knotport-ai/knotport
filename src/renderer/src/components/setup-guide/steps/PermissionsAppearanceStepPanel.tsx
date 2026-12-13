import React from 'react'
import { applyDocumentTheme } from '@/app-shell/appearance/document-theme'
import { resolvePaintedTheme } from '@/app-shell/appearance/terminal-app-theme'
import { AppIconSelector } from '@/components/settings/appearance/AppIconSelector'
import { AppearanceThemeControl } from '@/components/settings/appearance/themes/AppearanceThemeControl'
import { NotificationStep } from '@/components/onboarding/NotificationStep'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { normalizeAppIconId } from '../../../../../shared/app-lifecycle/identity/app-icon'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

export function PermissionsAppearanceStepPanel(): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)

  const applyTheme = (theme: GlobalSettings['theme']): void => {
    if (settings) {
      applyDocumentTheme(resolvePaintedTheme(settings, theme))
    } else {
      applyDocumentTheme(theme)
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      <NotificationStep settings={settings} updateSettings={updateSettings} />

      {settings ? (
        <section className="space-y-3 rounded-settings-group border border-border bg-settings-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h4 className="text-[13px] font-medium text-foreground">
                {t('quickTips.appearance.colorModeLabel', 'Color mode')}
              </h4>
              <p className="text-xs text-muted-foreground">
                {t(
                  'quickTips.appearance.colorModeDescription',
                  'Switch between Light, Dark, or match your system.'
                )}
              </p>
            </div>
            <AppearanceThemeControl
              label={t('quickTips.appearance.colorModeLabel', 'Color mode')}
              settings={settings}
              updateSettings={updateSettings}
              applyTheme={applyTheme}
            />
          </div>

          <div className="border-t border-border pt-4">
            <div className="mb-2 space-y-0.5">
              <h4 className="text-[13px] font-medium text-foreground">
                {t('quickTips.appearance.appIconLabel', 'App icon')}
              </h4>
              <p className="text-xs text-muted-foreground">
                {t(
                  'quickTips.appearance.appIconDescription',
                  'Choose the icon shown in the Dock and window switcher.'
                )}
              </p>
            </div>
            <AppIconSelector
              value={normalizeAppIconId(settings.appIcon)}
              onChange={(appIcon) => void updateSettings({ appIcon })}
            />
          </div>
        </section>
      ) : null}
    </div>
  )
}

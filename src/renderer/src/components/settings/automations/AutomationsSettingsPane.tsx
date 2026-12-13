import { CalendarClock } from 'lucide-react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsNavigationRow } from '../form-controls/SettingsNavigationRow'

export function AutomationsSettingsPane({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const openAutomationsPage = useAppStore((state) => state.openAutomationsPage)

  return (
    <div className="space-y-3">
      <SettingsGroup>
        <SettingsSwitchRow
          label={t('auto.components.settings.automations.d92f253d2d', 'Show automations button')}
          description={t(
            'auto.components.settings.automations.showButtonDescription',
            'Show the Automations shortcut in the sidebar.'
          )}
          checked={settings.showAutomationsButton !== false}
          onChange={() =>
            void updateSettings({
              showAutomationsButton: settings.showAutomationsButton === false
            })
          }
        />
      </SettingsGroup>
      <SettingsGroup
        title={t('auto.components.settings.automations.howItWorksTitle', 'How Automations work')}
        description={t(
          'auto.components.settings.automations.howItWorksDescription',
          'Schedule agent work once, then let Knotport create each run and keep its results together.'
        )}
      >
        <ol className="space-y-3 py-3">
          <li className="flex items-start gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-settings-control text-[11px] font-semibold text-muted-foreground">
              1
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-medium">
                {t('auto.components.settings.automations.defineStepTitle', 'Describe the work')}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'auto.components.settings.automations.defineStepDescription',
                  'Choose a project, agent, prompt, and schedule.'
                )}
              </p>
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-settings-control text-[11px] font-semibold text-muted-foreground">
              2
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-medium">
                {t('auto.components.settings.automations.runStepTitle', 'Knotport starts each run')}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'auto.components.settings.automations.runStepDescription',
                  'The selected agent gets a fresh workspace when the schedule is due.'
                )}
              </p>
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-settings-control text-[11px] font-semibold text-muted-foreground">
              3
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-medium">
                {t('auto.components.settings.automations.reviewStepTitle', 'Review the results')}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'auto.components.settings.automations.reviewStepDescription',
                  'Inspect recent runs and continue the work whenever you need to.'
                )}
              </p>
            </div>
          </li>
        </ol>

        <SettingsNavigationRow
          icon={<CalendarClock className="size-4" />}
          title={t('auto.components.settings.automations.9cb6e73d53', 'Open automations')}
          description={t(
            'auto.components.settings.automations.openAutomationsDescription',
            'Create schedules and inspect recent runs.'
          )}
          onClick={openAutomationsPage}
        />
      </SettingsGroup>
    </div>
  )
}

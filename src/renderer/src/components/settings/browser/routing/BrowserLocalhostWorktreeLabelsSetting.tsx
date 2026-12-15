import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'

type BrowserLocalhostWorktreeLabelsSettingProps = {
  settings: Pick<GlobalSettings, 'localhostWorktreeLabelsEnabled'>
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function BrowserLocalhostWorktreeLabelsSetting({
  settings,
  updateSettings
}: BrowserLocalhostWorktreeLabelsSettingProps): React.JSX.Element {
  const t = useTranslate()
  const title = t(
    'auto.components.settings.BrowserLocalhostWorktreeLabelsSetting.1af20fbf51',
    'Localhost worktree labels'
  )
  const description = t(
    'auto.components.settings.BrowserLocalhostWorktreeLabelsSetting.1db3c8b983',
    'Give each worktree a distinct localhost URL for its ports.'
  )

  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={['browser', 'localhost', 'ports', 'worktree', 'tabs', 'favicon', 'labels']}
    >
      <SettingsSwitchRow
        label={title}
        description={description}
        checked={settings.localhostWorktreeLabelsEnabled === true}
        onChange={() =>
          updateSettings({
            localhostWorktreeLabelsEnabled: settings.localhostWorktreeLabelsEnabled !== true
          })
        }
      />
    </SearchableSetting>
  )
}

import type React from 'react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import { matchesSettingsSearch } from '../search/settings-search'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { getGeneralTrackpadSearchEntries } from './general-search'

/** The two-finger history swipe; the list is empty off the macOS desktop app. */
export function GeneralTrackpadSettings({
  query,
  settings,
  updateSettings
}: {
  query: string
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [entry] = getGeneralTrackpadSearchEntries()
  if (!entry || !matchesSettingsSearch(query, [entry])) {
    return null
  }
  const enabled = settings.historySwipeNavigation !== false
  return (
    <SettingsGroup title={t('settings.general.historySwipe.group', 'Trackpad')}>
      <SearchableSetting
        title={entry.title}
        description={entry.description}
        keywords={entry.keywords}
      >
        <SettingsSwitchRow
          label={entry.title}
          description={entry.description}
          checked={enabled}
          onChange={() => updateSettings({ historySwipeNavigation: !enabled })}
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}

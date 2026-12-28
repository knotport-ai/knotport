import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  nativeChatShowsCiResultLines,
  nativeChatShowsTurnDiffSummary,
  nativeChatStepDensity,
  type NativeChatStepDensity
} from '../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { useAppStore } from '../../../store/index'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import {
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitchRow
} from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { matchesSettingsSearch } from '../search/settings-search'
import {
  getChatTurnActivityEntriesByKey,
  getChatTurnActivityTitle
} from './chat-turn-activity-search'
import { useTranslate } from '../../../i18n/use-translate'

/** What a turn did: how its steps show above the reply, and what shows under it, where each switch
 *  also has a Hide on its card. */
export function ChatTurnActivitySetting({
  settings,
  updateSettings,
  forceVisible = false
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  forceVisible?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const query = useAppStore((state) => state.settingsSearchQuery)
  const entries = getChatTurnActivityEntriesByKey()
  if (!forceVisible && !matchesSettingsSearch(query, Object.values(entries))) {
    return null
  }
  const turnDiffsShown = nativeChatShowsTurnDiffSummary(settings)
  const openedPullRequestsShown = settings.nativeChatOpenedPullRequests !== false
  const ciResultLinesShown = nativeChatShowsCiResultLines(settings)
  return (
    <SettingsGroup id="chat-turn-activity" title={getChatTurnActivityTitle(t)}>
      <SearchableSetting
        {...entries.stepDensity}
        id={entries.stepDensity.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsRow
          label={entries.stepDensity.title}
          description={entries.stepDensity.description}
          control={
            <SettingsSegmentedControl<NativeChatStepDensity>
              ariaLabel={entries.stepDensity.title}
              value={nativeChatStepDensity(settings)}
              options={[
                {
                  value: 'summary',
                  label: t('components.settings.nativeChat.stepDensitySummary', 'Summary')
                },
                {
                  value: 'every-step',
                  label: t('components.settings.nativeChat.stepDensityEveryStep', 'Show every step')
                }
              ]}
              onChange={(density) => updateSettings({ nativeChatStepDensity: density })}
            />
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.turnDiffs}
        id={entries.turnDiffs.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.turnDiffs.title}
          description={entries.turnDiffs.description}
          checked={turnDiffsShown}
          ariaLabel={entries.turnDiffs.title}
          onChange={() => updateSettings({ nativeChatTurnDiffSummary: !turnDiffsShown })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.openedPullRequests}
        id={entries.openedPullRequests.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.openedPullRequests.title}
          description={entries.openedPullRequests.description}
          checked={openedPullRequestsShown}
          ariaLabel={entries.openedPullRequests.title}
          onChange={() =>
            updateSettings({ nativeChatOpenedPullRequests: !openedPullRequestsShown })
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.ciResultLines}
        id={entries.ciResultLines.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.ciResultLines.title}
          description={entries.ciResultLines.description}
          checked={ciResultLinesShown}
          ariaLabel={entries.ciResultLines.title}
          onChange={() => updateSettings({ nativeChatCiResultLines: !ciResultLinesShown })}
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}

import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import {
  NETWORK_SHOW_SKILLS_BUTTON_SETTINGS_TARGET_ID,
  NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID
} from '../navigation/settings-navigation-types'

/** Local skill shortcuts; publishing and share links wait for server-side skill sharing. */
export function NetworkSkillSharingSection({
  settings,
  updateSettings,
  isWebClient
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => Promise<void>
  isWebClient: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const openSkillsPage = useAppStore((state) => state.openSkillsPage)
  if (isWebClient) {
    return null
  }
  const showSkillsButtonLabel = t(
    'auto.components.settings.shareSkills.showButton',
    'Show Skills button'
  )

  return (
    <SettingsGroup
      id={NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID}
      title={t('auto.components.skills.SkillsPage.f43ad6edf3', 'Skills')}
    >
      <SettingsRow
        id={NETWORK_SHOW_SKILLS_BUTTON_SETTINGS_TARGET_ID}
        label={showSkillsButtonLabel}
        description={t(
          'auto.components.settings.shareSkills.showButtonDescription',
          'Show the Skills shortcut in the sidebar.'
        )}
        setting="showSkillsButton"
        control={
          <Switch
            checked={settings.showSkillsButton === true}
            aria-label={showSkillsButtonLabel}
            onCheckedChange={() =>
              void updateSettings({ showSkillsButton: !settings.showSkillsButton })
            }
          />
        }
      />

      <section data-settings-row="" className="flex flex-wrap items-center gap-4 py-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-sm font-medium">
            {t('auto.components.settings.shareSkills.c07ba8ab0b', 'Open skills')}
          </h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'settings.skills.openSkillsLocalDescription',
              'Browse the skills your agents load, reveal their files, or delete them.'
            )}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={openSkillsPage}>
          {t('auto.components.settings.shareSkills.c07ba8ab0b', 'Open skills')}
          <ArrowRight className="size-3.5" />
        </Button>
      </section>
    </SettingsGroup>
  )
}

// Settings → Appearance: how closed cards leave their lists, and which effect Cancel plays.
import type React from 'react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  normalizeCardExitCancelEffect,
  normalizeCardExitMotion,
  type CardExitCancelEffect,
  type CardExitMotion
} from '../../../../../shared/settings/card-exit-motion'
import { useTranslate } from '@/i18n/use-translate'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsConditional } from '../section-layout/SettingsConditional'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import {
  CARD_EXIT_MOTION_SETTING_ID,
  getCardExitMotionEntries
} from './appearance-card-exit-motion-search'

export function CardExitMotionSetting({
  settings,
  updateSettings,
  forceVisible
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  forceVisible?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [motionEntry, cancelEntry] = getCardExitMotionEntries()
  const motion = normalizeCardExitMotion(settings.cardExitMotion)
  const cancelEffect = normalizeCardExitCancelEffect(settings.cardExitCancelEffect)
  return (
    <>
      <SearchableSetting
        id={CARD_EXIT_MOTION_SETTING_ID}
        title={motionEntry.title}
        description={motionEntry.description}
        keywords={motionEntry.keywords}
        forceVisible={forceVisible}
      >
        <SettingsRow
          label={motionEntry.title}
          description={motionEntry.description}
          control={
            <SettingsSegmentedControl<CardExitMotion>
              ariaLabel={motionEntry.title}
              value={motion}
              options={[
                {
                  value: 'expressive',
                  label: t('settings.appearance.cardExitMotion.expressive', 'Expressive')
                },
                {
                  value: 'subtle',
                  label: t('settings.appearance.cardExitMotion.subtle', 'Subtle')
                },
                { value: 'off', label: t('settings.appearance.cardExitMotion.off', 'Off') }
              ]}
              onChange={(cardExitMotion) => updateSettings({ cardExitMotion })}
            />
          }
        />
      </SearchableSetting>
      <SettingsConditional open={motion === 'expressive'}>
        <SearchableSetting
          title={cancelEntry.title}
          description={cancelEntry.description}
          keywords={cancelEntry.keywords}
          forceVisible={forceVisible}
        >
          <SettingsRow
            label={cancelEntry.title}
            description={cancelEntry.description}
            control={
              <SettingsSegmentedControl<CardExitCancelEffect>
                ariaLabel={cancelEntry.title}
                value={cancelEffect}
                options={[
                  {
                    value: 'burn',
                    label: t('settings.appearance.cardExitMotion.cancelEffect.burn', 'Burn')
                  },
                  {
                    value: 'plume',
                    label: t('settings.appearance.cardExitMotion.cancelEffect.plume', 'Plume')
                  },
                  {
                    value: 'blocks',
                    label: t('settings.appearance.cardExitMotion.cancelEffect.blocks', 'Blocks')
                  }
                ]}
                onChange={(cardExitCancelEffect) => updateSettings({ cardExitCancelEffect })}
              />
            }
          />
        </SearchableSetting>
      </SettingsConditional>
    </>
  )
}

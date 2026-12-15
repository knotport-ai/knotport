import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { getDefaultVoiceSettings } from '../../../../../shared/knotport-profiles/constants'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { VOICE_SETTING_ANCHORS } from './voice-pane-search'
import { VoiceDictationSettings } from './VoiceDictationSettings'
import { VoiceInputSettings } from './VoiceInputSettings'

type VoicePaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function VoicePane({ settings, updateSettings }: VoicePaneProps): React.JSX.Element {
  const t = useTranslate()
  // Keep fallback identity stable across renders.
  const [defaultVoiceSettings] = useState(getDefaultVoiceSettings)
  const voiceSettings = settings.voice ?? defaultVoiceSettings
  // Merge updates against the latest voice settings so back-to-back changes cannot overwrite each other.
  const voiceSettingsRef = useRef(voiceSettings)
  useEffect(() => {
    voiceSettingsRef.current = voiceSettings
  }, [voiceSettings])

  const updateVoiceSettings = useCallback(
    (updates: Partial<VoiceSettings>): void => {
      const next: VoiceSettings = {
        ...voiceSettingsRef.current,
        ...updates
      }
      voiceSettingsRef.current = next
      updateSettings({ voice: next })
    },
    [updateSettings]
  )

  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup id={VOICE_SETTING_ANCHORS.enabled}>
        <SettingsSwitchRow
          label={t('components.settings.voice.enable', 'Enable Voice')}
          checked={voiceSettings.enabled}
          onChange={() => updateVoiceSettings({ enabled: !voiceSettings.enabled })}
        />
      </SettingsGroup>
      <VoiceDictationSettings
        voiceSettings={voiceSettings}
        onUpdateVoiceSettings={updateVoiceSettings}
      />
      <VoiceInputSettings
        voiceSettings={voiceSettings}
        onUpdateVoiceSettings={updateVoiceSettings}
      />
    </div>
  )
}

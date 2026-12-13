import { useCallback, useEffect, useRef, useState } from 'react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { getDefaultVoiceSettings } from '../../../../../shared/knotport-profiles/constants'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { VoiceDictationSettings } from './VoiceDictationSettings'
import { VoiceInputSettings } from './VoiceInputSettings'

type VoicePaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function VoicePane({ settings, updateSettings }: VoicePaneProps): React.JSX.Element {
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

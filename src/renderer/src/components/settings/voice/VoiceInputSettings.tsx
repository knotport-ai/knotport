import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { VoiceMicrophoneSetting } from './VoiceMicrophoneSetting'
import { VOICE_SETTING_ANCHORS } from './voice-pane-search'

type VoiceInputSettingsProps = {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}

export function VoiceInputSettings({
  voiceSettings,
  onUpdateVoiceSettings
}: VoiceInputSettingsProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsGroup
      id={VOICE_SETTING_ANCHORS.microphone}
      title={t('auto.components.settings.VoiceMicrophoneSetting.label', 'Microphone')}
    >
      <VoiceMicrophoneSetting
        voiceSettings={voiceSettings}
        onUpdateVoiceSettings={onUpdateVoiceSettings}
      />
    </SettingsGroup>
  )
}

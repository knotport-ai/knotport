import uiLanguageLabels from '../../../../../shared/i18n/locales/ui-language-labels.json'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import {
  dictationShortcutMode,
  dictationShortcutModeSettings,
  type DictationShortcutMode
} from '../../../../../shared/speech/dictation/dictation-shortcut-mode'
import { useAppStore } from '@/store'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useShortcutKeyDetails, useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useTranslate } from '@/i18n/use-translate'
import { localizeUnassignedDisplay } from '@/i18n/unassigned-label'
import {
  voiceLanguagePillKind,
  type VoiceQuickLanguage
} from '@/components/voice/use-voice-language'
import { Button } from '../../ui/button'
import { SwapLabel } from '../../ui/swap-label'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { VOICE_SETTING_ANCHORS } from './voice-pane-search'

type VoiceDictationSettingsProps = {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}

function normalizeVoiceQuickLanguage(raw: string | undefined): VoiceQuickLanguage {
  const kind = voiceLanguagePillKind(raw)
  return kind === 'zh' || kind === 'en' ? kind : 'auto'
}

export function VoiceDictationSettings({
  voiceSettings,
  onUpdateVoiceSettings
}: VoiceDictationSettingsProps): React.JSX.Element {
  const t = useTranslate()
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const shortcut = localizeUnassignedDisplay(useShortcutLabel('voice.dictation'))
  const shortcutKeys = useShortcutKeyDetails('voice.dictation')
  const language = normalizeVoiceQuickLanguage(voiceSettings.dictationLanguage)
  const mode = dictationShortcutMode(voiceSettings)
  const languageLabel = t('components.settings.voice.language.title', 'Language')
  const modeLabel = t('components.settings.voice.mode.label', 'Dictation mode')
  const modeDescriptions = {
    auto: t(
      'components.settings.voice.mode.auto',
      'Tap {{shortcut}} to start or stop, or hold to talk.',
      { shortcut }
    ),
    hold: t('components.settings.voice.mode.hold', 'Talk while you hold {{shortcut}}.', {
      shortcut
    }),
    toggle: t(
      'components.settings.voice.mode.toggle',
      'Press {{shortcut}} to start, and again to stop.',
      { shortcut }
    )
  }

  return (
    <SettingsGroup>
      <SettingsRow
        id={VOICE_SETTING_ANCHORS.language}
        label={languageLabel}
        description={t(
          'components.settings.voice.language.description',
          'Choose the language for dictation and voice messages.'
        )}
        control={
          <SettingsSegmentedControl<VoiceQuickLanguage>
            size="sm"
            value={language}
            onChange={(next) => onUpdateVoiceSettings({ dictationLanguage: next })}
            ariaLabel={languageLabel}
            options={[
              {
                value: 'auto',
                label: t('components.settings.voice.language.auto', 'Auto')
              },
              {
                value: 'zh',
                label: t(
                  'components.settings.voice.language.zh',
                  uiLanguageLabels.voiceDefaults.chineseLanguageLabel
                )
              },
              {
                value: 'en',
                label: t('components.settings.voice.language.en', 'English')
              }
            ]}
          />
        }
      />
      <SettingsRow
        id={VOICE_SETTING_ANCHORS.shortcut}
        label={t('components.settings.voice.input.shortcut', 'Shortcut')}
        control={
          <div className="flex items-center gap-2">
            <ShortcutKeyCombo keys={shortcutKeys.keys} doubleTap={shortcutKeys.doubleTap} />
            <Button
              variant="ghost"
              size="xs"
              onClick={() => openSettingsTarget({ pane: 'shortcuts', repoId: null })}
            >
              {t('components.settings.voice.input.changeShortcut', 'Change')}
            </Button>
          </div>
        }
      />
      <SettingsRow
        id={VOICE_SETTING_ANCHORS.mode}
        label={modeLabel}
        description={<SwapLabel active={mode} options={modeDescriptions} />}
        control={
          <SettingsSegmentedControl<DictationShortcutMode>
            size="sm"
            value={mode}
            onChange={(next) => onUpdateVoiceSettings(dictationShortcutModeSettings(next))}
            ariaLabel={t('auto.components.settings.VoicePane.ba4a900d1d', 'Dictation Mode')}
            options={[
              {
                value: 'auto',
                label: t('auto.components.settings.VoicePane.dictationModeAuto', 'Auto')
              },
              { value: 'hold', label: t('auto.components.settings.VoicePane.174da92062', 'Hold') },
              {
                value: 'toggle',
                label: t('auto.components.settings.VoicePane.118b3c2dee', 'Toggle')
              }
            ]}
          />
        }
      />
    </SettingsGroup>
  )
}

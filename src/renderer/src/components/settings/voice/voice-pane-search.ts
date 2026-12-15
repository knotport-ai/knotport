import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

export const VOICE_SETTING_ANCHORS = {
  enabled: 'voice-enabled',
  language: 'voice-dictation-language',
  shortcut: 'voice-dictation-shortcut',
  mode: 'voice-dictation-mode',
  microphone: 'voice-microphone'
} as const

export const getVoicePaneSearchEntries = createLocalizedCatalog(() => [
  {
    targetSectionId: VOICE_SETTING_ANCHORS.enabled,
    title: translate('components.settings.voice.enable', 'Enable Voice'),
    keywords: [translate('listeningCopilot.create', 'New Listening Copilot')]
  },
  {
    targetSectionId: VOICE_SETTING_ANCHORS.language,
    title: translate('components.settings.voice.language.title', 'Language'),
    description: translate(
      'components.settings.voice.language.description',
      'Choose the language for dictation and voice messages.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.7640ed9848', 'voice'),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.089d31a45b',
        'dictation'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.dictationLanguageKeyword',
        'language'
      ),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.3d8b853963', 'speech'),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.322d457a0d',
        'transcription'
      ),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.10d45a9fce', 'stt')
    ]
  },
  {
    targetSectionId: VOICE_SETTING_ANCHORS.shortcut,
    title: translate('auto.components.settings.voice.pane.search.shortcutTitle', 'Shortcut'),
    description: translate(
      'auto.components.settings.voice.pane.search.shortcutDescription',
      'The key that starts dictation.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.7640ed9848', 'voice'),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.089d31a45b',
        'dictation'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.shortcutKeyword',
        'keyboard'
      )
    ]
  },
  {
    targetSectionId: VOICE_SETTING_ANCHORS.mode,
    title: translate('auto.components.settings.voice.pane.search.d0c230c061', 'Dictation mode'),
    description: translate(
      'auto.components.settings.voice.pane.search.748b33e531',
      'Toggle or hold-to-talk dictation behavior.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.7640ed9848', 'voice'),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.089d31a45b',
        'dictation'
      ),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.d86f5600da', 'mode'),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.6fa48bcd41', 'toggle'),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.064a9bd94a', 'hold'),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.931b1a9e53',
        'push to talk'
      )
    ]
  },
  {
    targetSectionId: VOICE_SETTING_ANCHORS.microphone,
    title: translate('auto.components.settings.voice.pane.search.microphoneTitle', 'Microphone'),
    description: translate(
      'auto.components.settings.voice.pane.search.microphoneDescription',
      'Choose which input device voice dictation uses.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.7640ed9848', 'voice'),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.089d31a45b',
        'dictation'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.e360027a65',
        'microphone'
      ),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.micInput', 'input'),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.micDevice', 'device'),
      ...translateSearchKeyword('auto.components.settings.voice.pane.search.micAirpods', 'airpods'),
      ...translateSearchKeyword(
        'auto.components.settings.voice.pane.search.micDefault',
        'system default'
      )
    ]
  }
])

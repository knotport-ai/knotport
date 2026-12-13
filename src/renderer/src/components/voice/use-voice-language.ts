// Shared helpers for the persisted voice transcription language preference.
import { useCallback } from 'react'
import { getDefaultVoiceSettings } from '../../../../shared/knotport-profiles/constants'
import { DICTATION_LANGUAGE_AUTO } from '../../../../shared/speech/models/dictation-language'
import { useAppStore } from '../../store/index'

export type VoiceQuickLanguage = 'auto' | 'zh' | 'en'
export type VoiceLanguagePillKind = VoiceQuickLanguage | 'other'

export function voiceLanguagePillKind(raw: string | undefined): VoiceLanguagePillKind {
  const normalized = raw?.trim().toLowerCase() ?? ''
  if (!normalized || normalized === DICTATION_LANGUAGE_AUTO) {
    return 'auto'
  }
  if (normalized === 'zh' || normalized.startsWith('zh-')) {
    return 'zh'
  }
  if (normalized === 'en' || normalized.startsWith('en-')) {
    return 'en'
  }
  return 'other'
}

export function nextVoiceLanguageOption(current: string | undefined): VoiceQuickLanguage {
  const kind = voiceLanguagePillKind(current)
  if (kind === 'auto') {
    return 'zh'
  }
  if (kind === 'zh') {
    return 'en'
  }
  return 'auto'
}

export function voiceTranscriptionLocaleParam(raw: string | undefined): string {
  const trimmed = raw?.trim()
  if (!trimmed || trimmed.toLowerCase() === DICTATION_LANGUAGE_AUTO) {
    return DICTATION_LANGUAGE_AUTO
  }
  const lower = trimmed.toLowerCase()
  if (lower === 'zh' || lower === 'zh-hans') {
    return 'zh-CN'
  }
  if (lower === 'zh-hant') {
    return 'zh-TW'
  }
  if (lower === 'en') {
    return 'en-US'
  }
  return trimmed
}

export function useVoiceLanguage(): {
  language: string
  locale: string
  pillKind: VoiceLanguagePillKind
  cycleLanguage: () => void
} {
  const voiceSettings = useAppStore((store) => store.settings?.voice)
  const updateSettings = useAppStore((store) => store.updateSettings)
  const language = voiceSettings?.dictationLanguage?.trim() || DICTATION_LANGUAGE_AUTO

  const cycleLanguage = useCallback(() => {
    const next = nextVoiceLanguageOption(language)
    const currentVoice = useAppStore.getState().settings?.voice ?? getDefaultVoiceSettings()
    void updateSettings({
      voice: {
        ...currentVoice,
        dictationLanguage: next
      }
    })
  }, [language, updateSettings])

  return {
    language,
    locale: voiceTranscriptionLocaleParam(language),
    pillKind: voiceLanguagePillKind(language),
    cycleLanguage
  }
}

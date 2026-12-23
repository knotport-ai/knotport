import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { speechModelRatingLanguage } from '../../../../shared/speech/models/speech-model-quality'
import { suggestSpeechModel } from '../../../../shared/speech/models/speech-model-suggestion'
import type { SpeechModelManifest, SpeechModelState } from '../../../../shared/speech/speech-types'
import { loadSpeechCatalog } from '../dictation/speech-model-update-check'
import { isSpeechModelReady } from '../dictation/speech-model-update-target'
import { isLocalDesktopWindow } from './speech-system-settings'

/** The best installed model for the language, or else the quick one to download for it. */
export function pickOfferedSpeechModel(
  catalog: readonly SpeechModelManifest[],
  states: readonly SpeechModelState[],
  language: string
): SpeechModelManifest | null {
  const installed = catalog.filter((model) =>
    isSpeechModelReady(states.find((state) => state.id === model.id))
  )
  return (
    suggestSpeechModel(installed, language, { favorAccuracy: true }) ??
    suggestSpeechModel(catalog, language, { favorAccuracy: false }) ??
    null
  )
}

/** An on-device model that can replace Apple Speech here; undefined while looking, null when none can. */
export function useOfferedSpeechModel(wanted: boolean): SpeechModelManifest | null | undefined {
  const [offered, setOffered] = useState<SpeechModelManifest | null>()
  useEffect(() => {
    if (!wanted) {
      return
    }
    let current = true
    const find = async (): Promise<SpeechModelManifest | null> => {
      // A browser's models live on its host, whose own window sets them up.
      if (!isLocalDesktopWindow()) {
        return null
      }
      const [catalog, states] = await Promise.all([
        loadSpeechCatalog(),
        window.api.speech.getModelStates()
      ])
      useAppStore.getState().setModelStates(states)
      const settings = useAppStore.getState().settings
      const language = speechModelRatingLanguage(
        settings?.voice?.dictationLanguage,
        navigator.language,
        settings?.uiLanguage
      )
      return pickOfferedSpeechModel(catalog, states, language ?? 'en')
    }
    void find()
      .catch(() => null)
      .then((model) => {
        if (current) {
          setOffered(model)
        }
      })
    return () => {
      current = false
    }
  }, [wanted])
  return offered
}

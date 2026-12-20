import type { NativeChatComposerInput } from './native-chat-composer-input'
import { useCallback, useState, type RefObject } from 'react'
import { useAppStore } from '../../../../store/index'
import { dispatchDictationControl } from '../../../dictation/dictation-control-events'

export function isZeroConfigVoiceAvailable(): boolean {
  if (typeof window !== 'undefined') {
    const api = window.api
    if (
      typeof api?.voiceTranscribeAudio === 'function' ||
      typeof api?.speech?.transcribeAudio === 'function'
    ) {
      return true
    }
    const platformInfo = api?.platform?.get?.()
    if (platformInfo) {
      return platformInfo.platform === 'darwin'
    }
  }
  if (typeof navigator !== 'undefined') {
    const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`
    if (/Mac|Darwin/i.test(ua)) {
      return true
    }
  }
  return false
}

export function useNativeChatDictation(
  textareaRef: RefObject<Pick<NativeChatComposerInput, 'focus'> | null>,
  disabled: boolean,
  options?: {
    onZeroConfigStart?: () => void
    /** The zero-config recorder is capturing audio, so the mic shows Stop. */
    zeroConfigActive?: boolean
    /** The zero-config recorder is transcribing, so the mic has nothing to start or stop. */
    zeroConfigBusy?: boolean
  }
): {
  dictationDisabled: boolean
  isDictating: boolean
  isDictationHoldMode: boolean
  usesZeroConfigRecorder: boolean
  toggleDictation: () => void
  startHoldDictation: () => void
  stopHoldDictation: () => void
} {
  const [dictationPressed, setDictationPressed] = useState(false)
  const dictationState = useAppStore((store) => store.dictationState)
  const voiceSettings = useAppStore((store) => store.settings?.voice)
  const legacyDictationConfigured =
    voiceSettings?.enabled === true && Boolean(voiceSettings?.sttModel?.trim())
  const zeroConfigAvailable = isZeroConfigVoiceAvailable()
  // Click recording uses the shared pill. Explicit hold-to-dictate keeps streaming into the field.
  const usesSharedRecorder =
    Boolean(options?.onZeroConfigStart) && voiceSettings?.dictationMode !== 'hold'
  const usesZeroConfigRecorder =
    zeroConfigAvailable && (!legacyDictationConfigured || usesSharedRecorder)
  const isDictating =
    Boolean(options?.zeroConfigActive) ||
    dictationPressed ||
    dictationState === 'starting' ||
    dictationState === 'listening' ||
    dictationState === 'stopping'
  const dictationDisabled =
    (!isDictating && (disabled || (!legacyDictationConfigured && !zeroConfigAvailable))) ||
    Boolean(options?.zeroConfigBusy)
  const focusForDictation = useCallback(() => textareaRef.current?.focus(), [textareaRef])
  const toggleDictation = useCallback(() => {
    if (usesZeroConfigRecorder && options?.onZeroConfigStart) {
      if (!disabled) {
        options.onZeroConfigStart()
      }
      return
    }
    if (isDictating) {
      dispatchDictationControl('stop')
    } else if (!dictationDisabled) {
      focusForDictation()
      dispatchDictationControl('toggle')
    }
  }, [dictationDisabled, disabled, focusForDictation, isDictating, options, usesZeroConfigRecorder])
  const startHoldDictation = useCallback(() => {
    if (disabled || dictationDisabled || isDictating) {
      return
    }
    if (usesZeroConfigRecorder && options?.onZeroConfigStart) {
      options.onZeroConfigStart()
      return
    }
    setDictationPressed(true)
    focusForDictation()
    dispatchDictationControl('start')
  }, [disabled, dictationDisabled, focusForDictation, isDictating, options, usesZeroConfigRecorder])
  const stopHoldDictation = useCallback(() => {
    setDictationPressed(false)
    if (!usesZeroConfigRecorder) {
      dispatchDictationControl('stop')
    }
  }, [usesZeroConfigRecorder])
  return {
    dictationDisabled,
    isDictating,
    isDictationHoldMode: legacyDictationConfigured && voiceSettings?.dictationMode === 'hold',
    usesZeroConfigRecorder,
    toggleDictation,
    startHoldDictation,
    stopHoldDictation
  }
}

export function nativeChatDictationFieldProps(
  dictation: ReturnType<typeof useNativeChatDictation>
) {
  return {
    dictationDisabled: dictation.dictationDisabled,
    isDictating: dictation.isDictating,
    isDictationHoldMode: dictation.isDictationHoldMode,
    onDictationToggle: dictation.toggleDictation,
    onDictationHoldStart: dictation.startHoldDictation,
    onDictationHoldEnd: dictation.stopHoldDictation
  }
}

// Combined dictation + zero-config voice recorder integration for Bot / Native Chat composers.
import { useCallback, type RefObject } from 'react'
import { useVoiceLanguage } from '../../../voice/use-voice-language'
import { useVoiceRecorder } from '../../../voice/use-voice-recorder'
import { VoiceRecordingRail } from '../../../voice/VoiceRecordingRail'
import { appendVoiceTranscript } from '../../../voice/voice-transcription'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { nativeChatDictationFieldProps, useNativeChatDictation } from './use-native-chat-dictation'

export function useNativeChatZeroConfigVoice(
  disabled: boolean,
  draft: string,
  textareaRef: RefObject<NativeChatComposerInput | null>,
  setDraft: (value: string) => void,
  setCaret: (caret: number) => void
) {
  const voiceRecorder = useVoiceRecorder({ disabled })
  const { locale: voiceLocale } = useVoiceLanguage()

  const transcribeIntoDraft = useCallback(() => {
    void voiceRecorder.finishForTranscription(voiceLocale).then((text) => {
      if (!text) {
        return
      }
      const next = appendVoiceTranscript(textareaRef.current?.value ?? draft, text)
      setDraft(next)
      setCaret(next.length)
      textareaRef.current?.focus()
    })
  }, [draft, setCaret, setDraft, textareaRef, voiceLocale, voiceRecorder])

  const onStartOrFinish = useCallback(() => {
    if (voiceRecorder.state.phase === 'idle') {
      void voiceRecorder.start()
    } else if (voiceRecorder.state.phase === 'recording') {
      transcribeIntoDraft()
    }
  }, [transcribeIntoDraft, voiceRecorder])

  const active = voiceRecorder.state.phase !== 'idle'
  const dictation = useNativeChatDictation(textareaRef, disabled, {
    onZeroConfigStart: onStartOrFinish,
    zeroConfigActive: active
  })

  return {
    ...nativeChatDictationFieldProps(dictation),
    voiceRecordingRail: active ? (
      <VoiceRecordingRail
        state={voiceRecorder.state}
        allowVoiceMessage={false}
        onCancel={voiceRecorder.cancel}
        onTranscribe={transcribeIntoDraft}
        onRetry={() => void voiceRecorder.start()}
      />
    ) : undefined
  }
}

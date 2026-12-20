// Combined dictation + zero-config voice recorder integration for Bot / Native Chat composers.
import { useCallback, type RefObject } from 'react'
import { useVoiceLanguage } from '../../../voice/use-voice-language'
import { useVoiceRecorder } from '../../../voice/use-voice-recorder'
import { VoiceRecordingRail } from '../../../voice/VoiceRecordingRail'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { sendNativeChatVoiceMessage } from '../submit/send-native-chat-voice-message'
import type { NativeChatStructuredComposerTransport } from '../submit/native-chat-structured-composer-transport'
import { appendVoiceTranscript } from '../../../voice/voice-transcription'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { nativeChatDictationFieldProps, useNativeChatDictation } from './use-native-chat-dictation'

export function useNativeChatZeroConfigVoice(
  disabled: boolean,
  textareaRef: RefObject<NativeChatComposerInput | null>,
  {
    draft,
    setDraft,
    setCaret
  }: {
    draft: string
    setDraft: (value: string) => void
    setCaret: (caret: number) => void
  },
  submission?: { draftScopeKey?: string; transport?: NativeChatStructuredComposerTransport }
) {
  const voiceRecorder = useVoiceRecorder({
    disabled,
    scopeKey: submission?.draftScopeKey,
    draftRef: textareaRef
  })
  const { locale: voiceLocale } = useVoiceLanguage()

  const sendVoice = useLatestHandler((voice: Parameters<typeof sendNativeChatVoiceMessage>[1]) =>
    sendNativeChatVoiceMessage(submission?.transport, voice)
  )
  const finishVoice = (): void => {
    void voiceRecorder.finishForVoiceMessage({ locale: voiceLocale, send: sendVoice })
  }
  const transcribeIntoDraft = useCallback(() => {
    void voiceRecorder.finishForTranscription(voiceLocale).then((text) => {
      if (!text?.trim()) {
        return
      }
      const next = appendVoiceTranscript(textareaRef.current?.value ?? draft, text)
      setDraft(next)
      setCaret(next.length)
    })
  }, [draft, setCaret, setDraft, textareaRef, voiceLocale, voiceRecorder])

  const phase = voiceRecorder.state.phase
  const onStartOrFinish = useCallback(() => {
    if (phase === 'recording') {
      transcribeIntoDraft()
    } else if (phase !== 'stopping' && phase !== 'transcribing') {
      // Idle, or a failed attempt whose rail still shows the error: record again.
      void voiceRecorder.start()
    }
  }, [phase, transcribeIntoDraft, voiceRecorder])

  // Only live capture is stoppable; a failed attempt keeps its rail but returns the mic to idle.
  const dictation = useNativeChatDictation(textareaRef, disabled, {
    onZeroConfigStart: onStartOrFinish,
    zeroConfigActive: phase === 'recording',
    zeroConfigBusy: phase === 'stopping' || phase === 'transcribing'
  })

  return {
    ...nativeChatDictationFieldProps(dictation),
    voiceRecordingRail:
      phase !== 'idle' ? (
        <VoiceRecordingRail
          state={voiceRecorder.state}
          readLevel={voiceRecorder.readLevel}
          onCancel={voiceRecorder.cancel}
          onTranscribe={() => transcribeIntoDraft()}
          onSend={
            submission?.transport && !submission.transport.pendingCreationId
              ? finishVoice
              : undefined
          }
          onRetry={phase === 'voice-send-error' ? finishVoice : () => void voiceRecorder.start()}
        />
      ) : undefined
  }
}

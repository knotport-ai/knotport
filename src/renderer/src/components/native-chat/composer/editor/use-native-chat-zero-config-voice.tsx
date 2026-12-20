// Combined dictation + zero-config voice recorder integration for Bot / Native Chat composers.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useVoiceLanguage } from '../../../voice/use-voice-language'
import { useVoiceRecorder } from '../../../voice/use-voice-recorder'
import { VoiceRecordingRail } from '../../../voice/VoiceRecordingRail'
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
  submission?: { draftScopeKey?: string; send?: () => void }
) {
  const voiceRecorder = useVoiceRecorder({
    disabled,
    scopeKey: submission?.draftScopeKey,
    draftRef: textareaRef
  })
  const { locale: voiceLocale } = useVoiceLanguage()

  const scopeKey = submission?.draftScopeKey
  const [sendRequest, setSendRequest] = useState<{ draft: string; scopeKey?: string } | null>(null)
  const handledRequest = useRef<typeof sendRequest>(null)
  const transcribeIntoDraft = useCallback(
    (send = false) => {
      void voiceRecorder.finishForTranscription(voiceLocale).then((text) => {
        if (!text?.trim()) {
          return
        }
        const next = appendVoiceTranscript(textareaRef.current?.value ?? draft, text)
        setDraft(next)
        setCaret(next.length)
        if (send) {
          // Publish the send intent after the external draft store has accepted the transcript.
          setSendRequest({ draft: next, scopeKey })
        }
      })
    },
    [draft, scopeKey, setCaret, setDraft, textareaRef, voiceLocale, voiceRecorder]
  )

  const phase = voiceRecorder.state.phase
  const send = submission?.send
  useEffect(() => {
    if (phase !== 'idle' || !sendRequest || sendRequest === handledRequest.current) {
      return
    }
    handledRequest.current = sendRequest
    if (sendRequest.scopeKey === scopeKey && sendRequest.draft === draft) {
      send?.()
    }
  }, [draft, phase, scopeKey, send, sendRequest])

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
          onSend={submission ? () => transcribeIntoDraft(true) : undefined}
          sendsTranscript
          onRetry={() => void voiceRecorder.start()}
        />
      ) : undefined
  }
}

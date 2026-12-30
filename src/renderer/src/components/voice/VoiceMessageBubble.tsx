// Kordi-style playable voice message bubble with scrubbable waveform and on-demand transcription.
import { SwapLabel } from '@/components/ui/swap-label'
import { Loader2, Pause, Play } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ChatVoiceAttachment } from '../../../../shared/conversations/chat-attachments'
import {
  formatVoiceDuration,
  getCachedVoiceTranscript,
  setCachedVoiceTranscript,
  transcribeAudioDataUrl
} from './voice-transcription'
import { useVoiceLanguage } from './use-voice-language'
import { VoiceFailureActions, VoiceFailureRetry } from './VoiceFailureActions'
import {
  voiceFailureDetail,
  voiceFailureFromError,
  voiceFailureFromResult,
  voiceFailureTitle,
  type VoiceFailure
} from './voice-failure'
import { CHAT_BUBBLE_RADIUS_CLASS } from '../people/chat-bubble-shape'
import { VoiceWaveform } from './VoiceWaveform'
import { useVoiceMessageEntrance } from './use-voice-message-entrance'
import './voice-message-entrance.css'

const VOICE_PLAY_EVENT = 'knotport:voice-message-play'

export type VoiceMessageBubbleProps = {
  messageId: string
  voice: ChatVoiceAttachment
  variant?: 'own' | 'peer'
  header?: React.ReactNode
  className?: string
}

export function VoiceMessageBubble({
  messageId,
  voice,
  variant = 'peer',
  header,
  className
}: VoiceMessageBubbleProps): React.JSX.Element {
  const t = useTranslate()
  const { locale: voiceLocale } = useVoiceLanguage()
  const playerKey = useId()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const entrance = useVoiceMessageEntrance(voice.id)
  const cacheKey = `${messageId}:${voice.id}`

  const initialTranscript = voice.transcript?.trim() || getCachedVoiceTranscript(cacheKey)
  const [playing, setPlaying] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [playbackError, setPlaybackError] = useState<string | null>(null)
  const [transcript, setTranscript] = useState<string | null>(initialTranscript)
  const [transcriptVisible, setTranscriptVisible] = useState(Boolean(initialTranscript))
  const [transcribing, setTranscribing] = useState(false)
  const [transcriptError, setTranscriptError] = useState<VoiceFailure | null>(null)

  const progress = voice.durationMs > 0 ? Math.max(0, Math.min(1, elapsedMs / voice.durationMs)) : 0

  useEffect(() => {
    const onOtherVoicePlay = (event: Event): void => {
      if ((event as CustomEvent<string>).detail === playerKey) {
        return
      }
      const audio = audioRef.current
      if (audio && !audio.paused) {
        audio.pause()
      }
      setPlaying(false)
    }
    window.addEventListener(VOICE_PLAY_EVENT, onOtherVoicePlay)
    return () => window.removeEventListener(VOICE_PLAY_EVENT, onOtherVoicePlay)
  }, [playerKey])

  const togglePlayback = async (): Promise<void> => {
    const audio = audioRef.current
    if (!audio) {
      return
    }
    setPlaybackError(null)
    if (playing || !audio.paused) {
      audio.pause()
      setPlaying(false)
      return
    }
    window.dispatchEvent(new CustomEvent(VOICE_PLAY_EVENT, { detail: playerKey }))
    try {
      await audio.play()
      setPlaying(true)
    } catch {
      setPlaying(false)
      setPlaybackError(t('voice.bubble.playbackUnavailable', 'Unavailable'))
    }
  }

  const handleSeek = (nextProgress: number): void => {
    const clamped = Math.max(0, Math.min(1, nextProgress))
    const nextMs = Math.round(voice.durationMs * clamped)
    setElapsedMs(nextMs)
    const audio = audioRef.current
    if (audio) {
      const durationSec =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : voice.durationMs / 1_000
      if (durationSec > 0) {
        audio.currentTime = durationSec * clamped
      }
    }
  }

  const runTranscription = async (): Promise<void> => {
    if (transcribing) {
      return
    }
    setTranscriptVisible(true)
    setTranscriptError(null)
    setTranscribing(true)
    try {
      const result = await transcribeAudioDataUrl(voice.dataUrl, voiceLocale)
      if (result.ok) {
        setCachedVoiceTranscript(cacheKey, result.text)
        setTranscript(result.text)
      } else {
        setTranscriptError(voiceFailureFromResult(result))
      }
    } catch (error) {
      setTranscriptError(
        voiceFailureFromError(
          error,
          t('voice.bubble.transcriptionFailed', 'Could not transcribe this voice message.')
        )
      )
    }
    setTranscribing(false)
  }

  const handleTranscriptButton = (): void => {
    if (transcribing) {
      return
    }
    if (transcript) {
      setTranscriptVisible((open) => !open)
      return
    }
    if (transcriptVisible && transcriptError) {
      setTranscriptVisible(false)
      return
    }
    void runTranscription()
  }

  const transcriptActionLabel = transcribing
    ? t('voice.recordingRail.transcribing', 'Transcribing…')
    : transcript && transcriptVisible
      ? t('voice.bubble.hideTranscript', 'Hide transcript')
      : transcript
        ? t('voice.bubble.showTranscript', 'Show transcript')
        : t('voice.recordingRail.transcribe', 'Transcribe')

  const bubble = (
    <div
      data-voice-message-bubble={voice.id}
      data-voice-variant={variant}
      className={cn(
        'flex w-[264px] max-w-full flex-col gap-1.5 px-3 py-2 text-sm',
        CHAT_BUBBLE_RADIUS_CLASS,
        variant === 'own'
          ? 'bg-chat-user-surface text-chat-foreground-strong'
          : 'bg-chat-peer-surface text-chat-foreground',
        className
      )}
    >
      {header}
      <audio
        ref={audioRef}
        src={voice.dataUrl}
        preload="metadata"
        onPlay={() => {
          window.dispatchEvent(new CustomEvent(VOICE_PLAY_EVENT, { detail: playerKey }))
          setPlaying(true)
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setElapsedMs(0)
          if (audioRef.current) {
            audioRef.current.currentTime = 0
          }
        }}
        onError={() => {
          setPlaying(false)
          setPlaybackError(t('voice.bubble.playbackUnavailable', 'Unavailable'))
        }}
        onTimeUpdate={(event) => {
          setElapsedMs(event.currentTarget.currentTime * 1_000)
        }}
      />
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          data-voice-play-button=""
          aria-label={
            playing
              ? t('voice.bubble.pause', 'Pause voice message')
              : t('voice.bubble.play', 'Play voice message')
          }
          onClick={() => void togglePlayback()}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-theme-accent-fill text-theme-accent-foreground transition-colors hover:bg-theme-accent-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {playing ? (
            <Pause className="size-3.5 fill-current" aria-hidden="true" />
          ) : (
            <Play className="ml-0.5 size-3.5 fill-current" aria-hidden="true" />
          )}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <VoiceWaveform
            samples={voice.waveform}
            progress={progress}
            count={28}
            onSeek={handleSeek}
            seekAriaLabel={t('voice.bubble.position', 'Voice message position')}
            seekValueText={`${formatVoiceDuration(elapsedMs)} / ${formatVoiceDuration(voice.durationMs)}`}
          />
          <div className="flex items-center justify-between gap-2 text-2xs text-chat-bubble-muted">
            <span
              data-voice-bubble-duration=""
              className={cn('tabular-nums', playbackError && 'text-destructive')}
            >
              {playbackError ?? formatVoiceDuration(playing ? elapsedMs : voice.durationMs)}
            </span>
            <button
              type="button"
              data-voice-transcribe-toggle=""
              aria-expanded={transcriptVisible}
              onClick={handleTranscriptButton}
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-2xs font-medium text-chat-bubble-muted transition-colors hover:bg-chat-quote-surface-hover hover:text-chat-foreground-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SwapLabel
                active={transcribing ? 'transcribing' : 'text'}
                align="center"
                className="items-center"
                options={{
                  text: (
                    <span aria-hidden="true" className="font-semibold">
                      Aa
                    </span>
                  ),
                  transcribing: (
                    <Loader2
                      className={cn(
                        'size-2.5',
                        transcribing && 'animate-spin motion-reduce:animate-none'
                      )}
                      aria-hidden="true"
                    />
                  )
                }}
              />
              <span>{transcriptActionLabel}</span>
            </button>
          </div>
        </div>
      </div>

      {transcriptVisible ? (
        <div
          data-voice-transcript-box=""
          className={cn(
            'text-xs leading-relaxed text-chat-foreground',
            transcriptError && !transcript && !transcribing
              ? 'border-t border-foreground/8 pt-1.5'
              : 'rounded-lg bg-chat-quote-surface px-2 py-1.5'
          )}
        >
          {transcript ? (
            <p className="whitespace-pre-wrap break-words select-text">{transcript}</p>
          ) : transcribing ? (
            <div role="status" className="flex items-center gap-1.5 text-muted-foreground">
              <Loader2
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>{t('voice.recordingRail.transcribing', 'Transcribing…')}</span>
            </div>
          ) : transcriptError ? (
            <div
              data-voice-failure={transcriptError.kind}
              className="-mt-0.5 flex flex-col gap-1.5"
            >
              <div className="-mr-2 flex h-[22px] items-center gap-2">
                <span
                  role="status"
                  title={voiceFailureDetail(transcriptError)}
                  className="min-w-0 flex-1 truncate leading-4 font-medium"
                >
                  {voiceFailureTitle(transcriptError.kind)}
                </span>
                <VoiceFailureRetry onRetry={() => void runTranscription()} />
              </div>
              <VoiceFailureActions
                kind={transcriptError.kind}
                onReady={() => void runTranscription()}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
  return (
    <div ref={entrance} className="voice-message-entrance">
      <div className="voice-message-entrance-content">{bubble}</div>
    </div>
  )
}

export function VoiceMessageList({
  messageId,
  attachments,
  variant = 'peer',
  bubbleClassName,
  firstHeader
}: {
  messageId: string
  attachments: readonly ChatVoiceAttachment[]
  variant?: 'own' | 'peer'
  bubbleClassName?: string
  firstHeader?: React.ReactNode
}): React.JSX.Element | null {
  if (attachments.length === 0) {
    return null
  }
  return (
    <>
      {attachments.map((voice, index) => (
        <VoiceMessageBubble
          key={voice.id}
          messageId={messageId}
          voice={voice}
          variant={variant}
          className={bubbleClassName}
          header={index === 0 ? firstHeader : undefined}
        />
      ))}
    </>
  )
}

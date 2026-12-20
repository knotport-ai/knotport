import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import uiLanguageLabels from '../../../../shared/i18n/locales/ui-language-labels.json'
import { AlertCircle, ArrowUp, Loader2, RotateCcw, Square, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { formatVoiceDuration } from './voice-transcription'
import { useVoiceLanguage, voiceLanguagePillKind } from './use-voice-language'
import { useLiveVoiceWaveform } from './use-live-voice-waveform'
import './voice-recording-rail.css'
import type { VoiceRecorderState } from './use-voice-recorder'

export type VoiceRecordingRailProps = {
  state: VoiceRecorderState
  readLevel: () => number | null
  onCancel: () => void
  onTranscribe: () => void
  onSend?: () => void
  onRetry?: () => void
}

export function VoiceRecordingRail({
  state,
  readLevel,
  onCancel,
  onTranscribe,
  onSend,
  onRetry
}: VoiceRecordingRailProps): React.JSX.Element {
  const t = useTranslate()
  const railRef = useRef<HTMLDivElement>(null)
  const discardRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    discardRef.current?.focus()
  }, [])
  const { language: activeLanguage, cycleLanguage: handleCycleLanguage } = useVoiceLanguage()
  const langKind = voiceLanguagePillKind(activeLanguage)
  const languageShortLabel =
    langKind === 'auto'
      ? t('voice.recordingRail.languageAuto', 'Auto')
      : langKind === 'zh'
        ? t('voice.recordingRail.languageZh', uiLanguageLabels.voiceDefaults.chineseLanguageLabel)
        : langKind === 'en'
          ? t('voice.recordingRail.languageEn', 'En')
          : activeLanguage.slice(0, 2).replace(/^[a-z]/, (ch) => ch.toUpperCase())
  const languageTooltip =
    langKind === 'auto'
      ? t(
          'voice.recordingRail.languageTooltipAuto',
          uiLanguageLabels.voiceDefaults.autoLanguageTooltip
        )
      : langKind === 'zh'
        ? t(
            'voice.recordingRail.languageTooltipZh',
            uiLanguageLabels.voiceDefaults.chineseLanguageTooltip
          )
        : langKind === 'en'
          ? t('voice.recordingRail.languageTooltipEn', 'Voice language: English')
          : t('voice.recordingRail.languageTooltipCustom', 'Voice language: {{language}}', {
              language: activeLanguage
            })
  const isRecording = state.phase === 'recording'
  const busy = state.phase === 'stopping' || state.phase === 'transcribing'
  const isTranscribing = state.phase === 'transcribing'
  useLayoutEffect(() => {
    const focused = document.activeElement
    if (
      busy &&
      focused instanceof HTMLButtonElement &&
      focused.disabled &&
      railRef.current?.contains(focused)
    ) {
      discardRef.current?.focus({ preventScroll: true })
    }
  }, [busy])
  const retry = state.phase === 'transcription-error' ? onTranscribe : onRetry
  const isError =
    state.phase === 'error' ||
    state.phase === 'transcription-error' ||
    state.phase === 'voice-send-error'
  const discard = isError
    ? t('voice.recordingRail.cancel', 'Cancel')
    : t('auto.components.dictation.DictationPillFailure.discard', 'Discard recording')
  const stop = isRecording
    ? t('voice.recordingRail.stopAndTranscribe', 'Stop and transcribe')
    : t('voice.recordingRail.transcribe', 'Transcribe')
  const send = t('voice.recordingRail.sendVoice', 'Send voice message')

  return (
    <div
      ref={railRef}
      role="region"
      aria-label={t('voice.recordingRail.regionLabel', 'Voice recording')}
      data-voice-recording-rail=""
      data-voice-phase={state.phase}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onCancel()
        }
      }}
      className="voice-recording-rail flex min-h-14 items-center gap-2 px-3 py-1.5"
    >
      <RecordingAction
        ref={discardRef}
        label={discard}
        onClick={onCancel}
        data-voice-rail-cancel=""
      >
        <Trash2 className="size-[17px]" aria-hidden="true" />
      </RecordingAction>
      {isError ? (
        <>
          <div className="flex min-w-0 flex-1 items-start gap-2 text-xs text-destructive">
            <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words" role="alert">
              {state.error ??
                t('voice.recordingRail.genericError', 'Could not complete voice recording.')}
            </span>
          </div>
          {retry ? (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={retry}
              data-voice-rail-retry=""
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span>{t('voice.recordingRail.retry', 'Try again')}</span>
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <span
            data-voice-duration=""
            className="min-w-[3ch] shrink-0 text-[13px] tabular-nums text-muted-foreground"
          >
            {formatVoiceDuration(state.durationMs)}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={handleCycleLanguage}
            aria-label={languageTooltip}
            title={languageTooltip}
            data-voice-language-pill=""
            data-voice-language={activeLanguage}
            className="shrink-0 rounded-full px-1.5 py-1 text-2xs text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          >
            {languageShortLabel}
          </button>
          <div className="flex min-w-0 flex-1 justify-end">
            <div className="voice-recording-meter relative h-7 w-full max-w-[296px]">
              <RecordingWaveform
                live={isRecording}
                readLevel={readLevel}
                samples={state.waveformSamples}
              />
              <span
                role="status"
                data-voice-transcribing-status=""
                className="voice-recording-status pointer-events-none absolute inset-0 flex items-center justify-end gap-2 pr-1 text-xs font-medium text-foreground"
              >
                {isTranscribing && (
                  <>
                    <Loader2
                      className="voice-recording-spinner size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {t('voice.recordingRail.transcribing', 'Transcribing…')}
                    </span>
                  </>
                )}
              </span>
            </div>
          </div>
          <RecordingAction
            label={stop}
            disabled={busy}
            onClick={onTranscribe}
            data-voice-rail-transcribe=""
          >
            <Square className="size-3.5 fill-current" aria-hidden="true" />
          </RecordingAction>
          {onSend ? (
            <RecordingAction
              className="voice-recording-send"
              label={send}
              disabled={busy}
              onClick={onSend}
              data-voice-rail-send=""
            >
              <ArrowUp className="size-[18px]" aria-hidden="true" />
            </RecordingAction>
          ) : null}
        </>
      )}
    </div>
  )
}

function RecordingAction({
  label,
  className,
  ...props
}: ComponentProps<'button'> & { label: string }): React.JSX.Element {
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={label}
            className={cn('voice-recording-control', className)}
            {...props}
          />
        </TooltipTrigger>
        <TooltipContent variant="borderless" sideOffset={7}>
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function RecordingWaveform({
  live,
  readLevel,
  samples
}: {
  live: boolean
  readLevel: () => number | null
  samples: readonly number[]
}): React.JSX.Element {
  const ref = useLiveVoiceWaveform(live, readLevel, samples)
  return (
    <canvas ref={ref} aria-hidden="true" className="voice-recording-waveform block h-full w-full" />
  )
}

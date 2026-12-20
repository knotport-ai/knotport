import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { AlertCircle, ArrowUp, Loader2, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { formatVoiceDuration } from './voice-transcription'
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
  state: recording,
  readLevel,
  onCancel,
  onTranscribe,
  onSend,
  onRetry
}: VoiceRecordingRailProps): React.JSX.Element | null {
  const t = useTranslate()
  const exiting = recording.phase === 'idle'
  const state = recording.departing ?? recording
  const railRef = useRef<HTMLDivElement>(null)
  const discardRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!exiting) {
      discardRef.current?.focus({ preventScroll: true })
    }
  }, [exiting])
  const isRecording = state.phase === 'recording'
  const busy = exiting || state.phase === 'stopping' || state.phase === 'transcribing'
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

  if (exiting && !recording.departing) {
    return null
  }
  return (
    <div
      ref={railRef}
      inert={exiting}
      aria-hidden={exiting || undefined}
      data-voice-rail-exiting={exiting ? '' : undefined}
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
            className="ml-0.5 min-w-[3ch] shrink-0 text-[13px] tabular-nums text-muted-foreground"
          >
            {formatVoiceDuration(state.durationMs)}
          </span>
          <div className="flex min-w-0 flex-1 justify-end">
            <div className="voice-recording-meter relative h-7 w-full max-w-[296px]">
              <RecordingWaveform
                live={isRecording && !exiting}
                frozen={busy}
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
            <span
              aria-hidden="true"
              className="text-sm leading-none font-[650] tracking-[-0.035em]"
            >
              Aa
            </span>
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
  onClick,
  ...props
}: ComponentProps<'button'> & { label: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const pressed = useRef(false)
  const dismiss = (): void => {
    pressed.current = true
    setOpen(false)
  }
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip
        open={open && !props.disabled}
        onOpenChange={(next) => setOpen(next && !pressed.current)}
      >
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={label}
            className={cn('voice-recording-control', className)}
            {...props}
            onPointerDown={dismiss}
            onPointerLeave={() => {
              pressed.current = false
            }}
            onBlur={() => {
              pressed.current = false
            }}
            onClick={(event) => {
              dismiss()
              onClick?.(event)
            }}
          />
        </TooltipTrigger>
        {open && !props.disabled ? (
          <TooltipContent variant="borderless" sideOffset={7}>
            {label}
          </TooltipContent>
        ) : null}
      </Tooltip>
    </TooltipProvider>
  )
}

function RecordingWaveform({
  live,
  frozen,
  readLevel,
  samples
}: {
  live: boolean
  frozen: boolean
  readLevel: () => number | null
  samples: readonly number[]
}): React.JSX.Element {
  const ref = useLiveVoiceWaveform(live, readLevel, samples, frozen)
  return (
    <canvas ref={ref} aria-hidden="true" className="voice-recording-waveform block h-full w-full" />
  )
}

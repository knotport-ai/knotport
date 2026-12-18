import uiLanguageLabels from '../../../../shared/i18n/locales/ui-language-labels.json'
// Option V1 Unified Recording Rail with Cancel, Transcribe, and optional Send voice exits.
import { AlertCircle, ArrowUp, Loader2, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatVoiceDuration } from './voice-transcription'
import { useVoiceLanguage, voiceLanguagePillKind } from './use-voice-language'
import { VoiceWaveform } from './VoiceWaveform'
import type { VoiceRecorderState } from './use-voice-recorder'

export type VoiceRecordingRailProps = {
  state: VoiceRecorderState
  allowVoiceMessage?: boolean
  language?: string
  onCycleLanguage?: () => void
  onCancel: () => void
  onTranscribe: () => void
  onSendVoice?: () => void
  onRetry?: () => void
  className?: string
}

export function VoiceRecordingRail({
  state,
  allowVoiceMessage = true,
  language: languageOverride,
  onCycleLanguage,
  onCancel,
  onTranscribe,
  onSendVoice,
  onRetry,
  className
}: VoiceRecordingRailProps): React.JSX.Element {
  const t = useTranslate()
  const persistedLanguage = useVoiceLanguage()
  const activeLanguage = languageOverride ?? persistedLanguage.language
  const handleCycleLanguage = onCycleLanguage ?? persistedLanguage.cycleLanguage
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
  const isTranscribing = state.phase === 'transcribing'
  const retry = state.phase === 'transcription-error' ? onTranscribe : onRetry
  const isError = state.phase === 'error' || state.phase === 'transcription-error'
  const showSendVoice = allowVoiceMessage && Boolean(onSendVoice)

  return (
    <div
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
      className={cn(
        'flex min-h-11 items-center justify-between gap-2.5 rounded-lg bg-muted/60 px-2.5 py-1.5',
        className
      )}
    >
      {isError ? (
        <>
          {/* The error says what to do next, so it wraps instead of truncating. */}
          <div className="flex min-w-0 flex-1 items-start gap-2 text-xs text-destructive">
            <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words" role="alert">
              {state.error ??
                t('voice.recordingRail.genericError', 'Could not complete voice recording.')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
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
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('voice.recordingRail.cancel', 'Cancel')}
              onClick={onCancel}
              data-voice-rail-cancel=""
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {isTranscribing ? (
              <Loader2
                className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <span
                data-voice-record-dot=""
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-destructive animate-pulse motion-reduce:animate-none"
              />
            )}
            <span
              data-voice-duration=""
              className="shrink-0 text-xs font-medium tabular-nums text-foreground"
            >
              {formatVoiceDuration(state.durationMs)}
            </span>
            {isTranscribing ? (
              <span
                role="status"
                data-voice-transcribing-status=""
                className="truncate text-xs text-muted-foreground"
              >
                {t('voice.recordingRail.transcribing', 'Transcribing…')}
              </span>
            ) : (
              <VoiceWaveform
                samples={state.waveformSamples}
                live={isRecording}
                count={28}
                className="flex-1 w-auto max-w-[240px]"
              />
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isTranscribing}
              onClick={handleCycleLanguage}
              aria-label={languageTooltip}
              title={languageTooltip}
              data-voice-language-pill=""
              data-voice-language={activeLanguage}
              className="inline-flex h-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-background/70 px-2 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {languageShortLabel}
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('voice.recordingRail.cancel', 'Cancel')}
              title={t('voice.recordingRail.cancel', 'Cancel')}
              onClick={onCancel}
              data-voice-rail-cancel=""
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant={showSendVoice ? 'secondary' : 'default'}
              size="xs"
              disabled={isTranscribing}
              onClick={onTranscribe}
              data-voice-rail-transcribe=""
            >
              {isTranscribing ? (
                <Loader2
                  className="size-3 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <span aria-hidden="true" className="font-semibold tracking-tight">
                  Aa
                </span>
              )}
              <span>
                {isTranscribing
                  ? t('voice.recordingRail.transcribing', 'Transcribing…')
                  : t('voice.recordingRail.transcribe', 'Transcribe')}
              </span>
            </Button>
            {showSendVoice ? (
              <Button
                type="button"
                variant="default"
                size="xs"
                disabled={isTranscribing}
                onClick={onSendVoice}
                data-voice-rail-send=""
              >
                <ArrowUp className="size-3.5" aria-hidden="true" />
                <span>{t('voice.recordingRail.sendVoice', 'Send voice')}</span>
              </Button>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}

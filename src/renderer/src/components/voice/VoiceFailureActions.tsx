import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { getDefaultVoiceSettings } from '../../../../shared/knotport-profiles/constants'
import type { SpeechModelManifest } from '../../../../shared/speech/speech-types'
import {
  voiceFailureNeedsSetup,
  type VoiceFailureKind
} from '../../../../shared/speech/voice-transcription-failure'
import { openVoiceSettings } from '../dictation/dictation-toasts'
import { useSpeechModelUpdateDownload } from '../dictation/use-speech-model-update-download'
import {
  openSpeechSettingsPane,
  speechSettingsPaneFor,
  speechSettingsPaneLabel
} from './speech-system-settings'
import { useOfferedSpeechModel } from './use-offered-speech-model'

const ignoreClose = (): void => undefined

/** "Whisper" for "Whisper Large v3 Turbo"; the tooltip carries the full name. */
const shortModelName = (model: SpeechModelManifest): string => model.label.split(' ')[0]

/** Switches to an on-device model, downloading it first when needed, then transcribes again. */
function OnDeviceModelAction({
  model,
  onReady
}: {
  model: SpeechModelManifest
  onReady?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const download = useSpeechModelUpdateDownload({ model }, ignoreClose)
  const { phase } = download
  const [requested, setRequested] = useState(false)

  useEffect(() => {
    if (!requested || (phase !== 'done' && phase !== 'failed')) {
      return
    }
    setRequested(false)
    if (phase === 'failed') {
      toast.error(t('speechModelUpdate.pill.failed', 'Download stopped. Check your connection.'))
      return
    }
    const { settings, updateSettingsOrThrow } = useAppStore.getState()
    void updateSettingsOrThrow({
      voice: { ...(settings?.voice ?? getDefaultVoiceSettings()), sttModel: model.id }
    }).then(onReady, () =>
      toast.error(
        t('voice.recovery.useModelFailed', 'Could not switch to {{model}}.', { model: model.label })
      )
    )
  }, [model, onReady, phase, requested, t])

  if (phase === 'downloading') {
    return (
      <Button
        type="button"
        variant="composer-pill"
        size="micro"
        data-voice-model-cancel=""
        title={t('voice.recovery.downloadingModel', 'Downloading {{model}}', {
          model: model.label
        })}
        onClick={() => {
          setRequested(false)
          download.cancel()
        }}
      >
        <span className="truncate tabular-nums">
          {t('voice.recovery.cancelDownload', 'Cancel · {{percent}}%', {
            percent: download.percent
          })}
        </span>
      </Button>
    )
  }
  const installed = phase === 'done'
  const names = { model: shortModelName(model), size: download.totalMb }
  return (
    <Button
      type="button"
      variant="composer-pill"
      size="micro"
      data-voice-use-model={model.id}
      title={
        installed
          ? model.label
          : t('voice.recovery.downloadModelDetail', 'Download {{model}} ({{size}} MB)', {
              model: model.label,
              size: download.totalMb
            })
      }
      onClick={() => {
        setRequested(true)
        if (!installed) {
          download.start()
        }
      }}
    >
      <span className="truncate">
        {installed
          ? t('voice.recovery.useModel', 'Use {{model}}', names)
          : t('voice.recovery.downloadModel', '{{model}} · {{size}} MB', names)}
      </span>
    </Button>
  )
}

/** One-click ways out of a voice failure: the macOS setting, or another speech engine. */
export function VoiceFailureActions({
  kind,
  onReady,
  className
}: {
  kind: VoiceFailureKind
  /** Another engine is in place, so the recording can be transcribed again. */
  onReady?: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const pane = speechSettingsPaneFor(kind)
  const needsEngine = voiceFailureNeedsSetup(kind)
  const model = useOfferedSpeechModel(needsEngine)
  if (!pane && !needsEngine) {
    return null
  }
  return (
    <div data-voice-failure-actions="" className={cn('flex min-w-0 flex-wrap gap-1.5', className)}>
      {pane ? (
        <Button
          type="button"
          variant="theme-accent-soft"
          size="micro"
          data-voice-open-system-settings={pane}
          title={speechSettingsPaneLabel(pane)}
          onClick={() => void openSpeechSettingsPane(pane)}
        >
          <span className="truncate">
            {pane === 'dictation'
              ? t('voice.recovery.enableDictation', 'Enable Dictation')
              : t('voice.recovery.openSettings', 'Open Settings')}
          </span>
        </Button>
      ) : null}
      {needsEngine && model ? <OnDeviceModelAction model={model} onReady={onReady} /> : null}
      {needsEngine && model === null ? (
        <Button
          type="button"
          variant="composer-pill"
          size="micro"
          data-voice-open-settings=""
          onClick={openVoiceSettings}
        >
          <span className="truncate">{t('voice.recovery.voiceSettings', 'Voice Settings')}</span>
        </Button>
      ) : null}
    </div>
  )
}

/** The quiet other try that ends every failure line. */
export function VoiceFailureRetry({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="micro"
      className="shrink-0"
      data-voice-failure-retry=""
      onClick={onRetry}
    >
      {t('voice.recordingRail.retry', 'Retry')}
    </Button>
  )
}

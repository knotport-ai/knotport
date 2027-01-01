import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Mic } from 'lucide-react'
import type { SpeechModelManifest, VoiceSettings } from '../../../../../shared/speech/speech-types'
import { useAppStore } from '@/store/index'
import { useVoiceMicrophoneTest } from './use-voice-microphone-test'
import { VoiceMicrophoneTestPanel } from './VoiceMicrophoneTestPanel'
import { Button } from '../../ui/button'
import { FieldHintRow } from '../../ui/field-hint-row'
import { Label } from '../../ui/label'
import { NoticeSlot } from '../../ui/notice-slot'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { useRememberedRowCount } from '../section-layout/use-remembered-row-count'
import {
  buildVoiceMicrophoneSelectOptions,
  microphoneDeviceIdFromSelectValue,
  resolveMicrophoneDevice
} from '@/components/dictation/microphone-devices'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { cn } from '@/lib/class-names'
import { useVoiceMicrophoneDevices } from './use-voice-microphone-devices'
import {
  isMicrophonePermissionDenied,
  microphoneAccessErrorMessage
} from './voice-microphone-access-errors'

type VoiceMicrophoneSettingProps = {
  voiceSettings: VoiceSettings
  readyModel?: SpeechModelManifest
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}

export function VoiceMicrophoneSetting({
  voiceSettings,
  readyModel,
  onUpdateVoiceSettings
}: VoiceMicrophoneSettingProps): React.JSX.Element {
  const t = useTranslate()
  const test = useVoiceMicrophoneTest(voiceSettings, readyModel)
  // Keeps the test's microphone from competing with a live dictation.
  const dictationActive = useAppStore((s) => s.dictationState !== 'idle')
  const languageRevision = useUiLanguageRevision()
  const { devices, devicesKnown, scan, refreshDevices } = useVoiceMicrophoneDevices(true)
  const [accessPending, setAccessPending] = useState(false)
  const [accessError, setAccessError] = useState<string | null>(null)
  const mountedRef = useMountedRef()

  // A generic stream grants discovery even when the saved device is stale.
  const openStreamAndRefreshDevices = useCallback(async (): Promise<void> => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    stream.getTracks().forEach((track) => track.stop())
    await refreshDevices()
  }, [refreshDevices])

  const requestMicrophoneAccess = useCallback(async (): Promise<void> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return
    }
    setAccessPending(true)
    setAccessError(null)
    try {
      try {
        await openStreamAndRefreshDevices()
        return
      } catch (error) {
        if (!isMicrophonePermissionDenied(error)) {
          throw error
        }
      }

      let result: Awaited<ReturnType<typeof window.api.developerPermissions.request>>
      try {
        result = await window.api.developerPermissions.request({ id: 'microphone' })
      } catch (error) {
        // The microphone was never reopened, so this is not an open failure.
        console.error('[voice] microphone permission request failed', error)
        if (mountedRef.current) {
          setAccessError(
            translate(
              'auto.components.settings.VoicePane.ad5d036ecc',
              'Could not request microphone permission. Voice dictation was not enabled.'
            )
          )
        }
        return
      }
      if (!mountedRef.current) {
        return
      }
      if (result.status !== 'granted') {
        // The page says it in plain words; the log keeps what the system answered, and only that.
        console.error('[voice] microphone access was not granted', result.status)
        setAccessError(
          result.openedSystemSettings
            ? translate(
                'auto.components.settings.VoiceMicrophoneSetting.openedSystemSettings',
                'Opened macOS Privacy & Security. Grant microphone access, then try again.'
              )
            : translate(
                'auto.components.settings.VoiceMicrophoneSetting.permissionDenied',
                'Microphone access is blocked. Grant it in your system settings, then try again.'
              )
        )
        return
      }
      await openStreamAndRefreshDevices()
      if (mountedRef.current) {
        toast.success(
          translate(
            'auto.components.settings.VoicePane.cd9fe37556',
            'Microphone permission granted'
          )
        )
      }
    } catch (error) {
      // The page says it in plain words; the reason goes to the log.
      console.error('[voice] microphone access failed', error)
      if (mountedRef.current) {
        setAccessError(microphoneAccessErrorMessage(error))
      }
    } finally {
      if (mountedRef.current) {
        setAccessPending(false)
      }
    }
  }, [mountedRef, openStreamAndRefreshDevices])

  const { options, selectedValue } = useMemo(
    () =>
      buildVoiceMicrophoneSelectOptions({
        devices,
        devicesKnown,
        preferredDeviceId: voiceSettings.microphoneDeviceId,
        preferredDeviceLabel: voiceSettings.microphoneDeviceLabel,
        systemDefaultLabel: t(
          'auto.components.settings.VoiceMicrophoneSetting.systemDefault',
          'System default'
        ),
        unavailableSuffix: t(
          'auto.components.settings.VoiceMicrophoneSetting.unavailable',
          'unavailable'
        )
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- translate() reads the UI language implicitly.
    [
      devices,
      devicesKnown,
      voiceSettings.microphoneDeviceId,
      voiceSettings.microphoneDeviceLabel,
      languageRevision,
      t
    ]
  )

  const scanned = scan.state !== 'pending'
  const scanError = scan.state === 'failed' ? microphoneAccessErrorMessage(scan.error) : undefined
  // Looking again may work where asking for a permission that is not the problem would not.
  const canOnlyRescan = scan.state === 'failed' && !isMicrophonePermissionDenied(scan.error)
  const showAccessHint = scan.state === 'empty' || scan.state === 'failed'
  const askedBefore = useRememberedRowCount(
    'microphone-access-request',
    scanned,
    showAccessHint ? 1 : 0
  )
  // Until this visit's scan answers, the request's space is held when it is likely to be needed: it was
  // last time, or this is the first visit and nothing has been picked. Access may have been granted
  // since, so the request itself waits.
  const accessHintHeld =
    !scanned && (askedBefore === null ? !voiceSettings.microphoneDeviceId : askedBefore > 0)
  const microphoneMissing =
    resolveMicrophoneDevice({
      devices: devicesKnown ? devices : null,
      preferredDeviceId: voiceSettings.microphoneDeviceId,
      preferredDeviceLabel: voiceSettings.microphoneDeviceLabel
    }).kind === 'missing'

  const testBusy = ['starting', 'recording', 'playing'].includes(test.phase.kind)

  return (
    <div data-settings-row="" className="space-y-2 py-3">
      {/* The controls move under the words where both don't fit, so the reasons stay readable. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_14rem]">
          <div className="space-y-1">
            <Label>{t('components.settings.voice.input.title', 'Input')}</Label>
            <p
              className={cn(
                'text-xs',
                microphoneMissing ? 'text-status-warning-text' : 'text-muted-foreground'
              )}
            >
              {microphoneMissing
                ? t(
                    'components.settings.voice.input.missing',
                    '{{microphone}} isn’t connected. Using the system default until it’s back.',
                    {
                      microphone:
                        voiceSettings.microphoneDeviceLabel ||
                        t('components.settings.voice.setup.savedMicrophone', 'Your microphone')
                    }
                  )
                : t(
                    'components.settings.voice.input.description',
                    'Follows your system setting unless you pick one.'
                  )}
            </p>
          </div>
          <NoticeSlot open={showAccessHint || accessHintHeld}>
            {/* The longest reason fills two lines, so it takes the hint's place without growing the row. */}
            <div
              className={cn(
                'flex flex-wrap items-center gap-2 pt-2',
                accessHintHeld && 'invisible'
              )}
              aria-hidden={accessHintHeld ? true : undefined}
              inert={accessHintHeld}
            >
              <FieldHintRow
                description={t(
                  'auto.components.settings.VoiceMicrophoneSetting.accessHint',
                  'Allow microphone access to list input devices.'
                )}
                error={canOnlyRescan ? scanError : (accessError ?? scanError)}
                lines={2}
                className="min-w-0 flex-[1_1_11rem] items-center"
              />
              <Button
                variant="outline"
                size="xs"
                className="shrink-0"
                disabled={accessPending}
                onClick={() => void (canOnlyRescan ? refreshDevices() : requestMicrophoneAccess())}
              >
                {canOnlyRescan
                  ? t('components.ui.dialog.tryAgain', 'Try again')
                  : t(
                      'auto.components.settings.VoiceMicrophoneSetting.allowAccess',
                      'Allow access'
                    )}
              </Button>
            </div>
          </NoticeSlot>
        </div>
        <div className="flex max-w-full items-center gap-4">
          <Select
            value={selectedValue}
            onOpenChange={(open) => {
              if (open) {
                void refreshDevices()
              }
            }}
            onValueChange={(value) => {
              const deviceId = microphoneDeviceIdFromSelectValue(value)
              if (!deviceId) {
                onUpdateVoiceSettings({
                  microphoneDeviceId: null,
                  microphoneDeviceLabel: null
                })
                return
              }
              const match = devices.find((device) => device.deviceId === deviceId)
              onUpdateVoiceSettings({
                microphoneDeviceId: deviceId,
                microphoneDeviceLabel: match?.label ?? voiceSettings.microphoneDeviceLabel
              })
            }}
          >
            <SelectTrigger
              size="xs"
              className="w-52 min-w-0 shrink"
              aria-label={t('auto.components.settings.VoiceMicrophoneSetting.label', 'Microphone')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={testBusy || dictationActive}
            onClick={() => void test.start()}
          >
            <Mic />
            {t('components.settings.voice.micTest.test', 'Test')}
          </Button>
        </div>
      </div>
      <VoiceMicrophoneTestPanel
        phase={test.phase}
        heard={test.heard}
        level={test.meter.level}
        modelLabel={readyModel?.label}
        microphoneError={microphoneAccessErrorMessage}
        onStop={test.stopRecording}
        onSkip={test.skipPlayback}
        onPlayAgain={test.play}
        onTestAgain={() => void test.start()}
      />
    </div>
  )
}

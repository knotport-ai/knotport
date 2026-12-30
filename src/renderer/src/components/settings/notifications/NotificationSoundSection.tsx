import { useState } from 'react'
import { toast } from 'sonner'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { usesCustomNotificationSound } from '../../../../../shared/notifications/notification-settings-types'
import { Label } from '../../ui/label'
import { Slider } from '../../ui/slider'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '../../ui/select'
import { Button } from '../../ui/button'
import { SwapSlot } from '../../ui/swap-label'
import { SettingsConditional } from '../section-layout/SettingsConditional'
import { FileAudio, Play, Upload, Volume2 } from 'lucide-react'
import { getNotificationSoundOptions } from '@/components/notifications/notification-sound-options'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'

const CHOOSE_CUSTOM_SOUND_VALUE = 'choose-custom-file'

type NotificationSoundSelectValue =
  | GlobalSettings['notifications']['customSoundId']
  | typeof CHOOSE_CUSTOM_SOUND_VALUE

function isNotificationSoundId(
  value: NotificationSoundSelectValue
): value is GlobalSettings['notifications']['customSoundId'] {
  return value !== CHOOSE_CUSTOM_SOUND_VALUE
}

type NotificationSoundSectionProps = {
  notificationSettings: GlobalSettings['notifications']
  notificationsEnabled: boolean
  volumeDraft: number
  onVolumeDraftChange: (value: number) => void
  onVolumeCommit: (value: number) => void
  onUpdateNotificationSettings: (updates: Partial<GlobalSettings['notifications']>) => Promise<void>
}

export function NotificationSoundSection({
  notificationSettings,
  notificationsEnabled,
  volumeDraft,
  onVolumeDraftChange,
  onVolumeCommit,
  onUpdateNotificationSettings
}: NotificationSoundSectionProps): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const [isPickingSound, setIsPickingSound] = useState(false)

  const previewSound = async (
    customSoundId: GlobalSettings['notifications']['customSoundId']
  ): Promise<void> => {
    if (!usesCustomNotificationSound(customSoundId)) {
      return
    }
    const result = await window.api.notifications.playSound({
      force: true,
      volume: volumeDraft
    })
    if (!result.played) {
      toast.error(
        t(
          'auto.components.settings.NotificationsPane.0fadad17ce',
          'Notification sound could not be played'
        )
      )
    }
  }

  const handleChooseCustomSound = async (): Promise<void> => {
    setIsPickingSound(true)
    try {
      const soundPath = await window.api.shell.pickAudio()
      if (soundPath) {
        await onUpdateNotificationSettings({ customSoundId: 'custom', customSoundPath: soundPath })
        await previewSound('custom')
      }
    } finally {
      if (mountedRef.current) {
        setIsPickingSound(false)
      }
    }
  }

  const handleSoundSelect = async (value: NotificationSoundSelectValue): Promise<void> => {
    if (!isNotificationSoundId(value)) {
      await handleChooseCustomSound()
      return
    }
    await onUpdateNotificationSettings({ customSoundId: value })
    await previewSound(value)
  }

  const filePlayback = window.api.notifications.supportsSoundFiles !== false
  const selectedSoundId =
    !filePlayback && usesCustomNotificationSound(notificationSettings.customSoundId)
      ? 'system'
      : notificationSettings.customSoundId
  const hasSoundFile = usesCustomNotificationSound(selectedSoundId)
  const soundOptions = getNotificationSoundOptions(notificationSettings.customSoundPath).filter(
    (option) => filePlayback || !usesCustomNotificationSound(option.id)
  )

  return (
    <div data-settings-row="" className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <FileAudio className="size-4" />
            <Label>
              {t('auto.components.settings.NotificationsPane.b3c7207c8f', 'Notification sound')}
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            {!filePlayback
              ? t(
                  'settings.notifications.systemSoundsOnly',
                  'This client supports System Default and Silent only.'
                )
              : t(
                  'auto.components.settings.NotificationsPane.2a2033c388',
                  'Choose a sound for desktop alerts.'
                )}
          </p>
        </div>
        <div className="flex max-w-full items-center gap-2">
          {filePlayback ? (
            <SwapSlot present={hasSoundFile}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void previewSound(selectedSoundId)}
              >
                <Play className="size-3.5" />
                {t('settings.notifications.preview', 'Preview')}
              </Button>
            </SwapSlot>
          ) : null}
          <Select
            value={selectedSoundId}
            disabled={!notificationsEnabled || isPickingSound}
            onValueChange={(value) => void handleSoundSelect(value as NotificationSoundSelectValue)}
          >
            <SelectTrigger className="w-48 min-w-0 max-w-full" size="sm">
              <SelectValue
                placeholder={t(
                  'auto.components.settings.NotificationsPane.c258cb96dc',
                  'Choose notification sound'
                )}
              />
            </SelectTrigger>
            <SelectContent align="start" className="w-[--radix-select-trigger-width]">
              {soundOptions.map((option) => {
                const OptionIcon = option.icon
                return (
                  <SelectItem key={option.id} value={option.id}>
                    <OptionIcon className="size-4" />
                    <span className="truncate">{option.title}</span>
                  </SelectItem>
                )
              })}
              {filePlayback ? (
                <>
                  <SelectSeparator />
                  <SelectItem value={CHOOSE_CUSTOM_SOUND_VALUE}>
                    <Upload className="size-4" />
                    <span>
                      {notificationSettings.customSoundPath
                        ? t(
                            'auto.components.settings.NotificationsPane.0b8141ed49',
                            'Change custom file'
                          )
                        : t(
                            'auto.components.settings.NotificationsPane.38e3bbeb25',
                            'Choose custom file'
                          )}
                    </span>
                  </SelectItem>
                </>
              ) : null}
            </SelectContent>
          </Select>
        </div>
      </div>
      <SettingsConditional open={filePlayback && Boolean(notificationSettings.customSoundPath)}>
        <p
          className="pt-3 font-mono text-xs wrap-anywhere text-muted-foreground select-text"
          title={notificationSettings.customSoundPath ?? undefined}
        >
          {t('auto.components.settings.NotificationsPane.4aa5085cd7', 'Custom:')}{' '}
          {notificationSettings.customSoundPath}
        </p>
      </SettingsConditional>
      <SettingsConditional open={hasSoundFile}>
        <div className="flex items-center gap-3 pt-4">
          <Volume2 className="size-4 text-muted-foreground" />
          <Slider
            value={[volumeDraft]}
            min={0}
            max={100}
            step={5}
            disabled={!notificationsEnabled}
            onValueChange={([value]) => onVolumeDraftChange(value)}
            onValueCommit={([value]) => onVolumeCommit(value)}
            className="flex-1"
            aria-label={t(
              'auto.components.settings.NotificationsPane.2a42dd8d6f',
              'Notification sound volume'
            )}
          />
          <span className="w-10 text-right font-mono text-xs tabular-nums text-muted-foreground">
            {volumeDraft}%
          </span>
        </div>
      </SettingsConditional>
    </div>
  )
}

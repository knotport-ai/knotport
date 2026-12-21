import { useEffect, useId, useState } from 'react'
import { Smartphone, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PairedMobileDevice } from '../paired-mobile-devices'
import { isPhoneActive } from './use-phone-paired-devices'
import { confirmPairedDeviceRevocation } from '../pairing/confirm-paired-device-revocation'

const SEEN_CLOCK_MS = 30_000

/** Re-reads the clock so "Active now" lapses while the popover stays open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), SEEN_CLOCK_MS)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function PairedPhoneCard({
  device,
  now,
  revoking,
  onRevoke,
  onTaskAccessChange
}: {
  device: PairedMobileDevice
  now: number
  revoking: boolean
  onRevoke: () => void
  onTaskAccessChange: (enabled: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const taskAccessId = useId()
  const pairedOn = t('components.mobile.popover.pairedOn', 'Paired {{date}}', {
    date: new Date(device.pairedAt).toLocaleDateString(intlLocale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    })
  })
  const seen = isPhoneActive(device, now)
    ? t('components.mobile.popover.activeNow', 'Active now')
    : device.lastSeenAt > 0
      ? t('components.mobile.popover.lastSeen', 'Last seen {{date}}', {
          date: new Date(device.lastSeenAt).toLocaleDateString(intlLocale, {
            month: 'short',
            day: 'numeric'
          })
        })
      : t('components.mobile.popover.notConnectedYet', 'Not connected yet')
  return (
    <li className="rounded-[9px] bg-modal-tonal-surface" data-phone-paired-device={device.deviceId}>
      <div className="flex min-h-12 items-center gap-2.5 px-2.5 py-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-modal-tonal-surface-active text-muted-foreground">
          <Smartphone className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] leading-[18px] font-medium">{device.name}</p>
          <p className="truncate text-xs leading-4 text-muted-foreground">
            {pairedOn} · {seen}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost-muted-destructive"
          size="icon-xs"
          onClick={onRevoke}
          disabled={revoking}
          aria-label={t('auto.components.mobile.MobileHero.34f878d04f', 'Revoke {{value0}}', {
            value0: device.name
          })}
          title={t('auto.components.mobile.MobileHero.f9cbf4bb53', 'Revoke device')}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      <div className="flex items-center gap-3 px-2.5 pt-[9px] pb-2.5 shadow-[inset_0_1px_0_var(--modal-tonal-hairline)]">
        <div className="min-w-0 flex-1">
          <label htmlFor={taskAccessId} className="block text-[13px] leading-[18px] font-medium">
            {t('components.mobile.taskAccess.label', 'Task access')}
          </label>
          <p id={`${taskAccessId}-hint`} className="text-xs leading-4 text-muted-foreground">
            {t(
              'components.mobile.taskAccess.hint',
              'Lets this phone see this computer’s tasks, answer their decisions and start new ones.'
            )}
          </p>
        </div>
        <Switch
          id={taskAccessId}
          tone="accent"
          checked={device.taskAccess === true}
          // A phone that never connected cannot store the grant yet.
          disabled={revoking || device.lastSeenAt <= 0}
          onCheckedChange={onTaskAccessChange}
          aria-describedby={`${taskAccessId}-hint`}
        />
      </div>
    </li>
  )
}

/** The popover's Paired tab: each phone with its Task access switch and revoke, then the way to pair another. */
export function PhonePairedDevicesTab({
  devices,
  loaded,
  revokingDeviceIds,
  onRevoke,
  onTaskAccessChange,
  footer
}: {
  devices: readonly PairedMobileDevice[]
  loaded: boolean
  revokingDeviceIds: readonly string[]
  onRevoke: (deviceId: string) => void
  onTaskAccessChange: (deviceId: string, enabled: boolean) => void
  footer: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow()
  return (
    <div className="flex flex-col">
      {devices.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {devices.map((device) => (
            <PairedPhoneCard
              key={device.deviceId}
              device={device}
              now={now}
              revoking={revokingDeviceIds.includes(device.deviceId)}
              onRevoke={() => {
                if (confirmPairedDeviceRevocation(device.name)) {
                  onRevoke(device.deviceId)
                }
              }}
              onTaskAccessChange={(enabled) => onTaskAccessChange(device.deviceId, enabled)}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-3 rounded-[9px] bg-modal-tonal-surface px-2.5 py-3 text-xs text-muted-foreground">
          {loaded
            ? t(
                'components.mobile.popover.noDevices',
                'No phones are paired with this computer yet.'
              )
            : t('components.mobile.popover.loadingDevices', 'Loading paired phones…')}
        </p>
      )}
      {footer}
    </div>
  )
}

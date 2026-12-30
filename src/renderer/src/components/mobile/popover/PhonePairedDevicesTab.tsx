import { useEffect, useId, useState } from 'react'
import { Smartphone, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyStateRetryButton } from '@/components/ui/EmptyState'
import { SkeletonText } from '@/components/ui/skeleton'
import { cn } from '@/lib/class-names'
import { Switch } from '@/components/ui/switch'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PhoneRoutePolicy } from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import type { PairedMobileDevice } from '../paired-mobile-devices'
import { useManagedRoute, type ManagedRoute } from '../use-managed-route'
import { PhoneLiveTransportPill, PhoneRoutePolicyMenu } from './PhoneRoutePolicyMenu'
import { isPhoneActive } from './use-phone-paired-devices'
import { confirmPairedDeviceRevocation } from '../pairing/confirm-paired-device-revocation'
import { usePairedPhonesFailureToast } from '../pairing/use-paired-phones-failure-toast'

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
  hasOwnGateway,
  ownGatewayHost,
  managedRoute,
  relayBlocked,
  onRevoke,
  onTaskAccessChange,
  onRoutePolicyChange
}: {
  device: PairedMobileDevice
  now: number
  revoking: boolean
  hasOwnGateway: boolean
  ownGatewayHost: string | null
  managedRoute: ManagedRoute
  relayBlocked: boolean
  onRevoke: () => void
  onTaskAccessChange: (enabled: boolean) => void
  onRoutePolicyChange?: (routePolicy: PhoneRoutePolicy) => void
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
  const devicePolicy: PhoneRoutePolicy = device.routePolicy ?? 'auto'
  return (
    <li className="rounded-[9px] bg-modal-tonal-surface" data-phone-paired-device={device.deviceId}>
      <div className="flex min-h-12 items-center gap-2.5 px-2.5 py-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-modal-tonal-surface-active text-muted-foreground">
          <Smartphone className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-[13px] leading-[18px] font-medium">{device.name}</p>
            {device.liveTransport ? (
              <PhoneLiveTransportPill transport={device.liveTransport} />
            ) : null}
          </div>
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
      {onRoutePolicyChange ? (
        <div className="flex items-center justify-between gap-3 px-2.5 py-2 shadow-[inset_0_1px_0_var(--modal-tonal-hairline)]">
          <span className="text-[13px] leading-[18px] font-medium">
            {t('components.mobile.route.connectionLabel', 'Connection')}
          </span>
          <PhoneRoutePolicyMenu
            value={devicePolicy}
            onChange={onRoutePolicyChange}
            hasOwnGateway={hasOwnGateway}
            ownGatewayHost={ownGatewayHost}
            managedRoute={managedRoute}
            relayBlocked={relayBlocked}
            disabled={revoking}
            ariaLabel={t(
              'components.mobile.route.deviceConnectionAria',
              'Connection route for {{device}}',
              { device: device.name }
            )}
          />
        </div>
      ) : null}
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

// The tab's one-line note: no phone yet, the list on its way, or why it could not be read.
const TONAL_LINE =
  'mt-3 rounded-[9px] bg-modal-tonal-surface px-2.5 py-3 text-xs text-muted-foreground'

/** The popover's Paired tab: each phone with its live pill, Connection route, Task access switch and revoke. */
export function PhonePairedDevicesTab({
  devices,
  loaded,
  loadError = false,
  retrying = false,
  onRetry,
  revokingDeviceIds,
  hasOwnGateway = false,
  ownGatewayHost = null,
  relayBlocked = false,
  onRevoke,
  onTaskAccessChange,
  onRoutePolicyChange,
  footer
}: {
  devices: readonly PairedMobileDevice[]
  loaded: boolean
  loadError?: boolean
  retrying?: boolean
  onRetry?: () => void
  revokingDeviceIds: readonly string[]
  hasOwnGateway?: boolean
  ownGatewayHost?: string | null
  relayBlocked?: boolean
  onRevoke: (deviceId: string) => void
  onTaskAccessChange: (deviceId: string, enabled: boolean) => void
  onRoutePolicyChange?: (deviceId: string, routePolicy: PhoneRoutePolicy) => void
  footer: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const { managedRoute } = useManagedRoute()
  const now = useNow()
  // With phones on screen they stay, and a toast says the list could not be read again.
  usePairedPhonesFailureToast(loadError, devices)
  const noDevices = t(
    'components.mobile.popover.noDevices',
    'No phones are paired with this computer yet.'
  )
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
              hasOwnGateway={hasOwnGateway}
              ownGatewayHost={ownGatewayHost}
              managedRoute={managedRoute}
              relayBlocked={relayBlocked}
              onRevoke={() => {
                if (confirmPairedDeviceRevocation(device.name)) {
                  onRevoke(device.deviceId)
                }
              }}
              onTaskAccessChange={(enabled) => onTaskAccessChange(device.deviceId, enabled)}
              onRoutePolicyChange={
                onRoutePolicyChange
                  ? (routePolicy) => onRoutePolicyChange(device.deviceId, routePolicy)
                  : undefined
              }
            />
          ))}
        </ul>
      ) : !loaded ? (
        // The empty sentence's own box, so whatever the answer brings lands in its place.
        <p
          className={TONAL_LINE}
          role="status"
          aria-busy="true"
          aria-label={t('emptyState.mobile.loadingPairedPhones', 'Loading paired phones')}
        >
          <SkeletonText>{noDevices}</SkeletonText>
        </p>
      ) : loadError ? (
        // In the same box: an unseen copy of the placeholder holds its height.
        <div className="grid">
          <p aria-hidden className={cn(TONAL_LINE, 'invisible col-start-1 row-start-1')}>
            <SkeletonText>{noDevices}</SkeletonText>
          </p>
          {/* A flex line, so the inline Try again sits within the note's own line height. */}
          <p className={cn(TONAL_LINE, 'col-start-1 row-start-1 flex items-center gap-2')}>
            <span role="status">
              {t('emptyState.mobile.pairedPhonesFailed', 'Couldn’t load paired phones')}
            </span>
            {onRetry ? (
              <EmptyStateRetryButton
                variant="link-quiet"
                size="inlineText"
                busy={retrying}
                onClick={onRetry}
              />
            ) : null}
          </p>
        </div>
      ) : (
        <p className={TONAL_LINE}>{noDevices}</p>
      )}
      {footer}
    </div>
  )
}

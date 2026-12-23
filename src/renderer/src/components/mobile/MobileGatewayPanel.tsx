import { ChevronDown, Cloud, Monitor } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useSettingsSurface } from '../settings/section-layout/settings-surface'
import { isTailnetIPv4Address } from '../../../../shared/network/tailnet-address'
import { MobileCloudGatewayManager } from './MobileCloudGatewayManager'
import { useMobileGatewayStatus } from './use-mobile-gateway-status'

const PRIVATE_NETWORK_INTERFACE =
  /^(?:utun|tun|tap|wg|wt|zt|ppp|ipsec|feth)|wireguard|zerotier|vpn/i

export function MobileGatewayPanel({
  onChanged,
  className
}: {
  onChanged?: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  // The open Settings page lists the two routes between hairlines; the Phone page keeps their fill.
  const openSurface = useSettingsSurface() === 'open'
  const routeClassName = cn('flex items-start gap-3', openSurface ? 'py-3' : 'p-3.5')
  const { status, networks, busy, onBusyChange, onStatus } = useMobileGatewayStatus(onChanged)

  if (!status) {
    return null
  }

  return (
    <section className={cn('text-left', className)}>
      <h3 className="mb-2 text-sm font-medium">
        {t('components.mobile.gateways.title', 'Gateways')}
      </h3>
      <div
        className={
          openSurface
            ? 'divide-y divide-settings-divider border-y border-settings-divider'
            : 'divide-y divide-border/50 overflow-hidden rounded-lg bg-settings-control'
        }
      >
        <div className={routeClassName}>
          <Monitor
            className={cn(
              'mt-0.5 shrink-0',
              openSurface ? 'size-4 text-muted-foreground' : 'size-5'
            )}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {t('components.mobile.gateways.design.direct', 'Direct connection')}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {networks?.length === 0
                ? t(
                    'components.mobile.gateways.design.directOffline',
                    'This computer has no network connection.'
                  )
                : t(
                    'components.mobile.gateways.design.directHint',
                    'Use the same Wi-Fi or private network to connect your phone.'
                  )}
            </p>
            {networks?.length ? (
              <details className="group mt-1.5 text-xs text-muted-foreground">
                <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded text-foreground/80 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                  {t('components.mobile.gateways.design.addresses', 'Network addresses')}
                  <ChevronDown
                    className="size-3 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <ul className="mt-1.5 space-y-1">
                  {networks.map(({ name, address }) => (
                    <li
                      key={`${name}/${address}`}
                      className="flex flex-wrap items-baseline gap-x-2"
                    >
                      <span>
                        {isTailnetIPv4Address(address)
                          ? t('components.mobile.gateways.networkTailscale', 'Tailscale')
                          : PRIVATE_NETWORK_INTERFACE.test(name)
                            ? t('components.mobile.gateways.networkPrivate', 'Private network')
                            : t('components.mobile.gateways.networkLocal', 'Wi‑Fi or cable')}
                      </span>
                      <code className="text-[11px] text-foreground/80">{address}</code>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </div>
        <div className={routeClassName}>
          <Cloud
            className={cn(
              'mt-0.5 shrink-0',
              openSurface ? 'size-4 text-muted-foreground' : 'size-5'
            )}
            aria-hidden="true"
          />
          <MobileCloudGatewayManager
            status={status}
            busy={busy}
            onBusyChange={onBusyChange}
            onStatus={onStatus}
          />
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {status.offlineAlertsEnrolled
          ? t('components.mobile.gateways.alertsOn', 'Offline alerts are enrolled.')
          : t('components.mobile.gateways.alertsOff', 'Offline alerts are not enrolled.')}
      </p>
    </section>
  )
}

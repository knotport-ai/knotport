import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { ChevronDown, Cloud, Monitor } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isTailnetIPv4Address } from '../../../../shared/network/tailnet-address'
import {
  reachablePairingInterfaces,
  type PairingNetworkInterface
} from '../../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import { MobileCloudGatewayManager, type MobileGatewayStatus } from './MobileCloudGatewayManager'

const PRIVATE_NETWORK_INTERFACE =
  /^(?:utun|tun|tap|wg|wt|zt|ppp|ipsec|feth)|wireguard|zerotier|vpn/i

const routeKey = (status: MobileGatewayStatus): string =>
  JSON.stringify([
    status.publicAccess,
    status.publicUrl,
    status.link?.relayGatewayId,
    status.link?.url,
    status.link?.connected
  ])

export function MobileGatewayPanel({
  onChanged,
  className
}: {
  onChanged?: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [status, setStatus] = useState<MobileGatewayStatus>()
  const [networks, setNetworks] = useState<PairingNetworkInterface[]>()
  const [busy, setBusy] = useState(false)

  const previousRoute = useRef<string | undefined>(undefined)
  const revision = useRef(0)
  const route = status && routeKey(status)
  useEffect(() => {
    if (previousRoute.current !== undefined && route !== previousRoute.current) {
      onChanged?.()
    }
    previousRoute.current = route
  }, [route, onChanged])

  useEffect(() => {
    if (busy) {
      return
    }
    let live = true
    const refresh = (): void => {
      const request = ++revision.current
      void window.api.mobile
        .gatewayLink({ action: 'status' })
        .then((result) => {
          if (live && request === revision.current) {
            setStatus(result.ok ? result : undefined)
          }
        })
        .catch(() => {
          if (live && request === revision.current) {
            setStatus(undefined)
          }
        })
      void window.api.mobile
        .listNetworkInterfaces()
        .then(({ interfaces }) => live && setNetworks(reachablePairingInterfaces(interfaces)))
        .catch(() => undefined)
    }
    const stop = installWindowVisibilityInterval({
      run: refresh,
      intervalMs: 5_000,
      slowWhileUnfocused: true
    })
    return () => {
      live = false
      stop()
    }
  }, [busy])

  if (!status) {
    return null
  }

  return (
    <section className={cn('text-left', className)}>
      <h3 className="mb-2 text-sm font-medium">
        {t('components.mobile.gateways.title', 'Gateways')}
      </h3>
      <div className="divide-y divide-border/50 overflow-hidden rounded-lg bg-settings-control">
        <div className="flex items-start gap-3 p-3.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Monitor className="size-4" aria-hidden="true" />
          </span>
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
        <div className="flex items-start gap-3 p-3.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Cloud className="size-4" aria-hidden="true" />
          </span>
          <MobileCloudGatewayManager
            status={status}
            busy={busy}
            onBusyChange={(active) => {
              if (active) {
                revision.current += 1
              }
              setBusy(active)
            }}
            onStatus={(next, routeChanged) => {
              if (routeChanged) {
                previousRoute.current = routeKey(next)
                onChanged?.()
              }
              setStatus(next)
            }}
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

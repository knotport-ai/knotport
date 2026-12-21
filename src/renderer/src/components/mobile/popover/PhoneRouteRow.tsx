import { Globe, Wifi } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { MobilePairingConnectionMode } from '../../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import { MobileCloudGatewayManager } from '../MobileCloudGatewayManager'
import { gatewayServiceStateLabel, useGatewayService } from '../use-gateway-service'
import { useMobileGatewayStatus } from '../use-mobile-gateway-status'

/**
 * How a phone will reach this computer, said in one line, with the way into gateways beside it:
 * the gateway service and the person's own gateways are managed in the same place.
 */
export function PhoneRouteRow({
  onRouteChanged,
  connectionMode,
  serviceFailed = false
}: {
  onRouteChanged: () => void
  connectionMode?: MobilePairingConnectionMode
  serviceFailed?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const gateway = useMobileGatewayStatus(onRouteChanged)
  const service = useGatewayService()
  const link = gateway.status?.link
  const usingLocalOnly = connectionMode === 'local-only'
  const serviceCarrying = service.usable && !serviceFailed
  const anywhere = !usingLocalOnly && (serviceCarrying || Boolean(link))
  const detail =
    usingLocalOnly && (service.usable || Boolean(link))
      ? t('components.mobile.route.localChoice', 'Same network selected for this pairing code.')
      : serviceCarrying
        ? t('components.mobile.route.via', '{{gateway}} · {{state}}', {
            gateway: service.official
              ? t('components.mobile.gateways.service.knotportName', 'Knotport Gateway')
              : t('components.mobile.gateways.service.name', 'Gateway service'),
            state: gatewayServiceStateLabel(service.state, t)
          })
        : link
          ? link.connected
            ? t('components.mobile.popover.gatewayConnected', '{{gateway}} · Connected', {
                gateway: link.relayLabel
              })
            : t('components.mobile.popover.gatewayConnecting', '{{gateway}} · Connecting…', {
                gateway: link.relayLabel
              })
          : serviceFailed
            ? t(
                'components.mobile.route.serviceUnavailableLocal',
                'Gateway unavailable · same network until paired again'
              )
            : service.host !== null
              ? service.state === 'blocked'
                ? t('components.mobile.route.serviceBlocked', 'Your team turned the gateway off.')
                : t(
                    'components.mobile.route.serviceSignIn',
                    'Sign in to your Knotport account to use the gateway.'
                  )
              : t(
                  'components.mobile.route.addGatewayHint',
                  'Add a gateway to reach this computer from anywhere.'
                )
  const RouteIcon = anywhere ? Globe : Wifi
  return (
    <div className="mt-3 flex items-center gap-2.5 rounded-[9px] bg-modal-tonal-surface px-2.5 py-2">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <RouteIcon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-[18px] font-medium">
          {anywhere
            ? t('components.mobile.route.anywhere', 'Works from anywhere')
            : t('components.mobile.route.sameNetwork', 'Works on the same network')}
        </p>
        <p
          className="truncate text-xs leading-4 text-muted-foreground"
          title={detail}
          data-phone-pairing-route=""
        >
          {detail}
        </p>
      </div>
      {gateway.status ? (
        <MobileCloudGatewayManager
          status={gateway.status}
          busy={gateway.busy}
          onBusyChange={gateway.onBusyChange}
          onStatus={gateway.onStatus}
          startAtAdd={!anywhere && service.host === null && !link}
          trigger={
            <Button type="button" variant="outline" size="xs" disabled={gateway.busy}>
              {service.host !== null || Boolean(link)
                ? t('components.mobile.gateways.design.manage', 'Manage gateways')
                : t('components.mobile.gateways.management.add', 'Add gateway')}
            </Button>
          }
        />
      ) : null}
    </div>
  )
}

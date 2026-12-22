import { useState } from 'react'
import { Cloud, Globe, Server, Wifi } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import {
  extractOwnGatewayHost,
  type PhoneRoutePolicy
} from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import { MobileCloudGatewayManager } from '../MobileCloudGatewayManager'
import { MobileRelaySignInPanel } from '../pairing/MobileRelaySignInPanel'
import { gatewayServiceStateLabel, useGatewayService } from '../use-gateway-service'
import { useMobileGatewayStatus } from '../use-mobile-gateway-status'
import { PhoneRoutePolicyMenu } from './PhoneRoutePolicyMenu'

/**
 * Chao's single compact route row above the pairing QR, upgraded with progressive-disclosure
 * route selection: Everyday users see 2 choices (Anywhere / Same network only); users with an
 * Own Cloud Gateway linked see 4 plain choices inside the same compact menu.
 */
function PhoneRouteRowWithOwnedGateway(
  props: Omit<PhoneRouteRowProps, 'gatewayState'>
): React.JSX.Element {
  const gateway = useMobileGatewayStatus(props.onRouteChanged)
  return <PhoneRouteRowContent {...props} gateway={gateway} />
}

type PhoneRouteRowProps = {
  onRouteChanged: () => void
  routePolicy: PhoneRoutePolicy
  onRoutePolicyChange: (next: PhoneRoutePolicy) => void
  relayBlocked?: boolean
  serviceFailed?: boolean
  gatewayState?: ReturnType<typeof useMobileGatewayStatus>
}

export function PhoneRouteRow(props: PhoneRouteRowProps): React.JSX.Element {
  if (props.gatewayState) {
    return <PhoneRouteRowContent {...props} gateway={props.gatewayState} />
  }
  return <PhoneRouteRowWithOwnedGateway {...props} />
}

function PhoneRouteRowContent({
  routePolicy,
  onRoutePolicyChange,
  relayBlocked = false,
  serviceFailed = false,
  gateway
}: Omit<PhoneRouteRowProps, 'gatewayState'> & {
  gateway: ReturnType<typeof useMobileGatewayStatus>
}): React.JSX.Element {
  const t = useTranslate()
  const service = useGatewayService()
  const authStatus = useAppStore((state) => state.knotportProfileAuthStatus)
  const signedIn = authStatus?.state === 'connected'
  const reconnectRequired = authStatus?.state === 'reconnect-required'
  const customGatewayService = service.host !== null && !service.official
  const configured = authStatus?.configured !== false || customGatewayService
  const authorizedForRelay = signedIn || customGatewayService
  const link = gateway.status?.link ?? null
  const hasOwnGateway = Boolean(link)
  const ownGatewayHost = extractOwnGatewayHost(link?.url, link?.relayLabel)
  const [managerOpen, setManagerOpen] = useState(false)
  const [managerStartAtAdd, setManagerStartAtAdd] = useState(false)

  const needsSignIn =
    !relayBlocked &&
    configured &&
    !authorizedForRelay &&
    ((routePolicy === 'auto' && !hasOwnGateway) || routePolicy === 'knotport-cloud')

  const serviceCarrying = service.usable && !serviceFailed

  const headline =
    routePolicy === 'same-network'
      ? t('components.mobile.route.sameNetwork', 'Works on the same network')
      : routePolicy === 'own-gateway'
        ? t('components.mobile.route.policy.ownGateway', 'Own gateway')
        : routePolicy === 'knotport-cloud'
          ? t('components.mobile.route.policy.knotportCloud', 'Knotport Cloud')
          : t('components.mobile.route.anywhere', 'Works from anywhere')

  const detail =
    routePolicy === 'same-network'
      ? t('components.mobile.route.sameNetworkDetail', 'Wi-Fi or Tailscale only · remote off')
      : routePolicy === 'own-gateway'
        ? link?.connected
          ? t('components.mobile.popover.gatewayConnected', '{{gateway}} · Connected', {
              gateway: ownGatewayHost ?? link.relayLabel
            })
          : t('components.mobile.popover.gatewayConnecting', '{{gateway}} · Connecting…', {
              gateway: ownGatewayHost ?? link?.relayLabel ?? ''
            })
        : routePolicy === 'knotport-cloud'
          ? serviceFailed
            ? t(
                'components.mobile.route.serviceUnavailableLocal',
                'Gateway unavailable · same network until paired again'
              )
            : serviceCarrying
              ? t('components.mobile.route.via', '{{gateway}} · {{state}}', {
                  gateway: service.official
                    ? t('components.mobile.route.policy.knotportCloud', 'Knotport Cloud')
                    : t('components.mobile.gateways.service.name', 'Gateway service'),
                  state: gatewayServiceStateLabel(service.state, t)
                })
              : needsSignIn
                ? t(
                    'components.mobile.route.serviceSignIn',
                    'Sign in to your Knotport account to use the gateway.'
                  )
                : t('components.mobile.route.cloudAway', 'Wi-Fi at home · Knotport Cloud away')
          : hasOwnGateway
            ? t(
                'components.mobile.route.autoWithGateway',
                'Wi-Fi, then {{gateway}} or Knotport Cloud',
                { gateway: ownGatewayHost ?? link?.relayLabel ?? '' }
              )
            : serviceFailed
              ? t(
                  'components.mobile.route.serviceUnavailableLocal',
                  'Gateway unavailable · same network until paired again'
                )
              : serviceCarrying
                ? t('components.mobile.route.via', '{{gateway}} · {{state}}', {
                    gateway: service.official
                      ? t('components.mobile.route.policy.knotportCloud', 'Knotport Cloud')
                      : t('components.mobile.gateways.service.name', 'Gateway service'),
                    state: gatewayServiceStateLabel(service.state, t)
                  })
                : t('components.mobile.route.cloudAway', 'Wi-Fi at home · Knotport Cloud away')

  const RouteIcon =
    routePolicy === 'same-network'
      ? Wifi
      : routePolicy === 'own-gateway'
        ? Server
        : routePolicy === 'knotport-cloud'
          ? Cloud
          : Globe
  const iconToneClass =
    routePolicy === 'same-network'
      ? 'bg-status-wash text-status-success'
      : routePolicy === 'knotport-cloud'
        ? 'bg-status-wash text-status-warning-text'
        : 'bg-status-wash text-badge-info'

  return (
    <>
      <div className="mt-3 flex items-center gap-2.5 rounded-[9px] bg-modal-tonal-surface px-2.5 py-2">
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-lg',
            iconToneClass
          )}
        >
          <RouteIcon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-[18px] font-medium">{headline}</p>
          <p
            className="truncate text-xs leading-4 text-muted-foreground"
            title={detail}
            data-phone-pairing-route=""
          >
            {detail}
          </p>
        </div>
        <PhoneRoutePolicyMenu
          value={routePolicy}
          onChange={onRoutePolicyChange}
          hasOwnGateway={hasOwnGateway}
          ownGatewayHost={ownGatewayHost}
          relayBlocked={relayBlocked}
          disabled={gateway.busy}
          onManageGateways={
            gateway.status
              ? (startAtAdd) => {
                  setManagerStartAtAdd(startAtAdd)
                  setManagerOpen(true)
                }
              : undefined
          }
        />
      </div>
      {needsSignIn ? (
        <div className="mt-2 overflow-hidden rounded-[9px] bg-modal-tonal-surface">
          <MobileRelaySignInPanel reconnectRequired={reconnectRequired} />
        </div>
      ) : null}
      {gateway.status ? (
        <MobileCloudGatewayManager
          status={gateway.status}
          busy={gateway.busy}
          onBusyChange={gateway.onBusyChange}
          onStatus={gateway.onStatus}
          startAtAdd={managerStartAtAdd}
          open={managerOpen}
          onOpenChange={setManagerOpen}
          trigger={null}
        />
      ) : null}
    </>
  )
}

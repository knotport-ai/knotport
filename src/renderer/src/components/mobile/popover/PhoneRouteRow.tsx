import { useState } from 'react'
import { Cloud, Globe, Server, Wifi } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useSettingsSurface } from '../../settings/section-layout/settings-surface'
import { useAppStore } from '@/store'
import {
  extractOwnGatewayHost,
  type PhoneRoutePolicy
} from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import { hasAnyGateway } from '../gateway-entry'
import { gatewayHealthLabel, gatewayServiceName } from '../gateway-service-health-copy'
import { MobileCloudGatewayManager } from '../MobileCloudGatewayManager'
import { MobileRelaySignInPanel } from '../pairing/MobileRelaySignInPanel'
import { useManagedRoute } from '../use-managed-route'
import { useMobileGatewayStatus } from '../use-mobile-gateway-status'
import { PhoneRoutePolicyMenu } from './PhoneRoutePolicyMenu'

/**
 * Chao's single compact route row above the pairing QR, upgraded with progressive-disclosure
 * route selection: Everyday users see 2 choices (Anywhere / Same network only); users with an
 * own gateway linked see more plain choices inside the same compact menu.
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
  const openSurface = useSettingsSurface() === 'open'
  const { managedRoute, health } = useManagedRoute()
  const { service } = health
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

  const needsSignIn =
    !relayBlocked &&
    configured &&
    !authorizedForRelay &&
    ((routePolicy === 'auto' && !hasOwnGateway) || routePolicy === 'knotport-cloud')

  // The chosen route stays saved; the row shows what a phone paired now would actually get.
  const shownPolicy: PhoneRoutePolicy =
    managedRoute !== 'on' &&
    (routePolicy === 'knotport-cloud' || (routePolicy === 'auto' && !hasOwnGateway))
      ? 'same-network'
      : routePolicy

  const headline =
    shownPolicy === 'same-network'
      ? t('components.mobile.route.sameNetwork', 'Works on the same network')
      : shownPolicy === 'own-gateway'
        ? t('components.mobile.route.policy.ownGateway', 'Own gateway')
        : shownPolicy === 'knotport-cloud'
          ? t('components.mobile.route.policy.knotportCloud', 'Knotport Gateway')
          : t('components.mobile.route.anywhere', 'Works from anywhere')

  const sameNetworkDetail = (): string => {
    if (routePolicy === 'same-network') {
      return t('components.mobile.route.sameNetworkDetail', 'Wi-Fi or Tailscale only · remote off')
    }
    if (health.kind === 'not-available') {
      return t(
        'components.mobile.route.managedNotAvailable',
        'Knotport Gateway isn’t available yet'
      )
    }
    return managedRoute === 'available'
      ? t(
          'components.mobile.route.addGatewayHint',
          'Add a gateway to reach this computer from anywhere.'
        )
      : t('components.mobile.route.sameNetworkFallback', 'Wi-Fi or Tailscale')
  }
  const managedDetail = (): string => {
    if (serviceFailed) {
      return t(
        'components.mobile.route.serviceUnavailableLocal',
        'Gateway unavailable · same network until paired again'
      )
    }
    if (needsSignIn) {
      return t(
        'components.mobile.route.serviceSignIn',
        'Sign in to your Knotport account to use the gateway.'
      )
    }
    const healthy =
      health.kind === 'connected' ||
      health.kind === 'ready' ||
      health.kind === 'checking' ||
      health.kind === 'off'
    return healthy && (service.official || service.host === null)
      ? t('components.mobile.route.cloudAway', 'Wi-Fi at home, Knotport Gateway away')
      : t('components.mobile.route.via', '{{gateway}} · {{state}}', {
          gateway: gatewayServiceName(service.official, t),
          state: gatewayHealthLabel(health, t)
        })
  }
  const detail =
    shownPolicy === 'same-network'
      ? sameNetworkDetail()
      : shownPolicy === 'own-gateway'
        ? link?.connected
          ? t('components.mobile.popover.gatewayConnected', '{{gateway}} · Connected', {
              gateway: ownGatewayHost ?? link.relayLabel
            })
          : t('components.mobile.popover.gatewayConnecting', '{{gateway}} · Connecting…', {
              gateway: ownGatewayHost ?? link?.relayLabel ?? ''
            })
        : shownPolicy === 'knotport-cloud' || !hasOwnGateway
          ? managedDetail()
          : managedRoute === 'on'
            ? t(
                'components.mobile.route.autoWithGateway',
                'Wi-Fi, then {{gateway}} or Knotport Gateway',
                { gateway: ownGatewayHost ?? link?.relayLabel ?? '' }
              )
            : t('components.mobile.route.autoOwnOnly', 'Wi-Fi, then {{gateway}}', {
                gateway: ownGatewayHost ?? link?.relayLabel ?? ''
              })

  const RouteIcon =
    shownPolicy === 'same-network'
      ? Wifi
      : shownPolicy === 'own-gateway'
        ? Server
        : shownPolicy === 'knotport-cloud'
          ? Cloud
          : Globe
  const iconToneClass =
    shownPolicy === 'same-network'
      ? 'bg-status-wash text-status-success'
      : shownPolicy === 'knotport-cloud'
        ? 'bg-status-wash text-status-warning-text'
        : 'bg-status-wash text-badge-info'

  return (
    <>
      <div
        className={cn(
          'flex items-center',
          openSurface
            ? 'gap-3 py-1'
            : 'mt-3 gap-2.5 rounded-[9px] bg-modal-tonal-surface px-2.5 py-2'
        )}
      >
        <span
          className={cn(
            'flex shrink-0 items-center justify-center',
            openSurface ? 'size-4 self-start pt-0.5' : 'size-7 rounded-lg',
            iconToneClass,
            openSurface && 'bg-transparent'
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
          managedRoute={managedRoute}
          relayBlocked={relayBlocked}
          disabled={gateway.busy}
          hasGateways={gateway.status !== undefined && hasAnyGateway(gateway.status, service)}
          onManageGateways={gateway.status ? () => setManagerOpen(true) : undefined}
        />
      </div>
      {needsSignIn ? (
        <div
          className={cn(
            'mt-2',
            !openSurface && 'overflow-hidden rounded-[9px] bg-modal-tonal-surface'
          )}
        >
          <MobileRelaySignInPanel reconnectRequired={reconnectRequired} />
        </div>
      ) : null}
      {gateway.status ? (
        <MobileCloudGatewayManager
          status={gateway.status}
          busy={gateway.busy}
          onBusyChange={gateway.onBusyChange}
          onStatus={gateway.onStatus}
          open={managerOpen}
          onOpenChange={setManagerOpen}
          trigger={null}
        />
      ) : null}
    </>
  )
}

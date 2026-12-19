import { ChevronRight, Cloud, Monitor, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { MobileCloudGatewayManager, type MobileGatewayStatus } from '../MobileCloudGatewayManager'
import { useMobileGatewayStatus } from '../use-mobile-gateway-status'

function gatewayRouteLabel(status: MobileGatewayStatus | undefined, t: Translate): string {
  const link = status?.link
  if (link) {
    return link.connected
      ? t('components.mobile.popover.gatewayConnected', '{{gateway}} · Connected', {
          gateway: link.relayLabel
        })
      : t('components.mobile.popover.gatewayConnecting', '{{gateway}} · Connecting…', {
          gateway: link.relayLabel
        })
  }
  if (status?.publicAccess && status.publicUrl !== null) {
    return t('components.mobile.gateways.connecting', 'Connecting…')
  }
  return t('components.mobile.gateways.design.direct', 'Direct connection')
}

type PhonePairingFooterProps =
  | { tab: 'pair'; onRouteChanged: () => void; onGetApp: () => void }
  | { tab: 'paired'; onPairAnother: () => void }

/** Quiet footer: which route a phone takes (Gateways) and the way into managing it, plus the tab's next step. */
export function PhonePairingFooter(props: PhonePairingFooterProps): React.JSX.Element {
  const t = useTranslate()
  const gateway = useMobileGatewayStatus(props.tab === 'pair' ? props.onRouteChanged : undefined)
  const manage = gateway.status ? (
    <MobileCloudGatewayManager
      status={gateway.status}
      busy={gateway.busy}
      onBusyChange={gateway.onBusyChange}
      onStatus={gateway.onStatus}
      trigger={
        <Button
          type="button"
          variant={props.tab === 'pair' ? 'link-quiet' : 'link-muted'}
          size="inlineText"
          disabled={gateway.busy}
        >
          {props.tab === 'pair'
            ? t('auto.components.mobile.DesktopPairingNotificationToast.manage', 'Manage')
            : t('components.mobile.gateways.design.manage', 'Manage gateways')}
          <ChevronRight aria-hidden />
        </Button>
      }
    />
  ) : null

  if (props.tab === 'paired') {
    return (
      <div className="mt-3 flex min-h-5 items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
        <Button type="button" variant="link-quiet" size="inlineText" onClick={props.onPairAnother}>
          <Plus aria-hidden />
          {t('auto.components.mobile.MobileHero.ff48d9d520', 'Pair another device')}
        </Button>
        <span className="flex-1" />
        {manage}
      </div>
    )
  }

  const RouteIcon = gateway.status?.link ? Cloud : Monitor
  return (
    <div className="mt-2.5 flex min-h-5 items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
      <RouteIcon className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate" data-phone-pairing-route="">
        {t('components.mobile.popover.gatewayRoute', 'Gateways · {{route}}', {
          route: gatewayRouteLabel(gateway.status, t)
        })}
      </span>
      <Button type="button" variant="link-muted" size="inlineText" onClick={props.onGetApp}>
        {t('components.mobile.popover.getApp', 'Get the app')}
      </Button>
      {manage ? (
        <>
          <span aria-hidden>·</span>
          {manage}
        </>
      ) : null}
    </div>
  )
}

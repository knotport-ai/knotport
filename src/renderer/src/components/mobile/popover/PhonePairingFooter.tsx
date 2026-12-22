import { ChevronRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { hasAnyGateway } from '../gateway-entry'
import { MobileCloudGatewayManager } from '../MobileCloudGatewayManager'
import { useGatewayService } from '../use-gateway-service'
import { useMobileGatewayStatus } from '../use-mobile-gateway-status'

type PhonePairingFooterProps =
  | { tab: 'pair'; onGetApp: () => void }
  | { tab: 'paired'; onPairAnother: () => void }

/** Quiet footer: the tab's next step, and on the Paired tab the way into managing gateways. */
export function PhonePairingFooter(props: PhonePairingFooterProps): React.JSX.Element {
  const t = useTranslate()
  if (props.tab === 'pair') {
    return (
      <div className="mt-2.5 flex min-h-5 items-center justify-end gap-1.5 px-0.5 text-xs text-muted-foreground">
        <Button type="button" variant="link-muted" size="inlineText" onClick={props.onGetApp}>
          {t('components.mobile.popover.getApp', 'Get the app')}
        </Button>
      </div>
    )
  }
  return <PairedFooter onPairAnother={props.onPairAnother} />
}

function PairedFooter({ onPairAnother }: { onPairAnother: () => void }): React.JSX.Element {
  const t = useTranslate()
  const gateway = useMobileGatewayStatus()
  const service = useGatewayService()
  return (
    <div className="mt-3 flex min-h-5 items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
      <Button type="button" variant="link-quiet" size="inlineText" onClick={onPairAnother}>
        <Plus aria-hidden />
        {t('auto.components.mobile.MobileHero.ff48d9d520', 'Pair another device')}
      </Button>
      <span className="flex-1" />
      {gateway.status ? (
        <MobileCloudGatewayManager
          status={gateway.status}
          busy={gateway.busy}
          onBusyChange={gateway.onBusyChange}
          onStatus={gateway.onStatus}
          trigger={
            <Button type="button" variant="link-muted" size="inlineText" disabled={gateway.busy}>
              {hasAnyGateway(gateway.status, service)
                ? t('components.mobile.gateways.design.manage', 'Manage gateways')
                : t('components.mobile.gateways.management.addTitle', 'Add a gateway')}
              <ChevronRight aria-hidden />
            </Button>
          }
        />
      ) : null}
    </div>
  )
}

import { CloudOff } from 'lucide-react'
import { Button } from '../ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MobileRelayMintFailure } from '../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'
import { useGatewayServiceHealth } from './use-gateway-service-health'

function reason(failure: MobileRelayMintFailure, t: Translate): string {
  if (failure.code === 'relay_signed_out') {
    return t(
      'components.mobile.gateways.service.issueSignedOut',
      'Sign in to your Knotport account again to use the gateway.'
    )
  }
  if (failure.code === 'relay_director_token_exchange_401') {
    return t(
      'components.mobile.gateways.service.issueUnauthorized',
      'The gateway rejected this computer’s credentials.'
    )
  }
  if (
    failure.code === 'relay_not_entitled' ||
    failure.code === 'relay_director_token_exchange_403'
  ) {
    return t(
      'components.mobile.gateways.service.issueNotAllowed',
      'This account can’t use the gateway.'
    )
  }
  if (failure.code === 'relay_host_limit') {
    return t(
      'components.mobile.gateways.service.issueComputerLimit',
      'Your plan’s computer limit is reached. You can request more under Knotport Gateway.'
    )
  }
  if (failure.code === 'relay_rate_limited') {
    return t(
      'components.mobile.gateways.service.issueBusy',
      'The gateway is busy. Try again in a minute.'
    )
  }
  return t(
    'components.mobile.gateways.service.issueUnreachable',
    'The gateway can’t be reached right now.'
  )
}

/** A quiet line under a pairing code that had to leave the gateway service out. */
export function GatewayServiceNotice({
  failure,
  busy,
  onRetry,
  className
}: {
  /** Null renders nothing. */
  failure: MobileRelayMintFailure | null
  busy: boolean
  onRetry: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const { kind } = useGatewayServiceHealth()
  if (failure === null) {
    return null
  }
  const notAvailable = kind === 'not-available'
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg bg-status-warning-background px-2.5 py-2 text-xs leading-4 text-muted-foreground',
        className
      )}
      role="status"
      data-testid="gateway-service-notice"
    >
      <CloudOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        {notAvailable
          ? t(
              'components.mobile.gateways.service.issueNotAvailable',
              'Knotport Gateway isn’t available yet.'
            )
          : reason(failure, t)}{' '}
        {t(
          'components.mobile.gateways.service.issueLocalCode',
          'Phones paired with this code work on the same network until paired again.'
        )}
      </p>
      {notAvailable ? null : (
        <Button
          type="button"
          variant="link-quiet"
          size="inlineText"
          disabled={busy}
          onClick={onRetry}
        >
          {t('components.mobile.gateways.service.retry', 'Try again')}
        </Button>
      )}
    </div>
  )
}

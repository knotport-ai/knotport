import { Check } from 'lucide-react'
import { useState } from 'react'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  GatewayAllowanceRequestFailureReason,
  GatewayServiceAccount
} from '../../../../shared/gateway/gateway-service-account'
import { Button } from '../ui/button'
import { noteGatewayMoreRequest } from './gateway-service-account-store'

function refusalMessage(reason: GatewayAllowanceRequestFailureReason, t: Translate): string {
  switch (reason) {
    case 'requests-closed':
      return t(
        'components.mobile.gateways.service.request.closed',
        'Requests aren’t open right now.'
      )
    case 'cooldown':
      return t(
        'components.mobile.gateways.service.request.cooldown',
        'Your last request was answered recently. Ask again later.'
      )
    case 'account-suspended':
      return t(
        'components.mobile.gateways.service.suspended',
        'This account is paused on the gateway. Contact support to restore it.'
      )
    case 'rate-limited':
      return t(
        'components.mobile.gateways.service.planRateLimited',
        'The gateway is busy right now. Try again in a minute.'
      )
    default:
      return t(
        'components.mobile.gateways.service.request.failed',
        'Couldn’t send your request. Try again.'
      )
  }
}

/** Asking for a larger allowance. The service alone decides whether this account may, and when. */
export function MobileGatewayAllowance({
  account,
  onStale
}: {
  account: GatewayServiceAccount
  /** The service refused what it had offered, so what is shown is out of date. */
  onStale: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<GatewayAllowanceRequestFailureReason | null>(null)
  const { moreRequest, canRequestMore, computerLimitReached, plan } = account
  const failure = refusal ? (
    <p className="text-xs leading-relaxed text-destructive" role="alert">
      {refusalMessage(refusal, t)}
    </p>
  ) : null

  if (moreRequest?.status === 'pending') {
    return (
      <p className="flex items-center gap-2 py-3 text-[13px] font-medium" role="status">
        <Check className="size-4 text-status-success" aria-hidden="true" />
        {t('components.mobile.gateways.service.request.sent', 'Request sent · {{date}}', {
          date: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(
            moreRequest.requestedAt
          )
        })}
      </p>
    )
  }
  if (!canRequestMore) {
    return moreRequest?.status === 'declined' || failure ? (
      <div className="py-3 text-[13px]">
        {failure ??
          t('components.mobile.gateways.service.request.declined', 'Your limit wasn’t changed.')}
      </div>
    ) : null
  }

  const pressing =
    computerLimitReached || account.quotaState === 'over' || account.quotaState === 'abuse'
  const send = async (): Promise<void> => {
    setSending(true)
    setRefusal(null)
    const answer = await window.api.mobile
      .requestGatewayAllowance?.()
      .catch(() => ({ ok: false as const, reason: 'unreachable' as const }))
    setSending(false)
    if (answer?.ok) {
      noteGatewayMoreRequest(answer.moreRequest, answer.canRequestMore)
      return
    }
    const reason = answer?.reason ?? 'unreachable'
    setRefusal(reason)
    if (reason === 'requests-closed' || reason === 'cooldown' || reason === 'account-suspended') {
      onStale()
    }
  }
  return (
    <div className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 text-[13px] text-muted-foreground">
          {computerLimitReached
            ? t(
                'components.mobile.gateways.service.request.computerHint',
                'Your plan covers {{count}} computers.',
                {
                  count: plan.maxComputers,
                  defaultValue_one: 'Your plan covers {{count}} computer.'
                }
              )
            : t(
                'components.mobile.gateways.service.upgradeHint',
                'Need more data or more computers?'
              )}
        </p>
        <Button
          type="button"
          size="sm"
          variant={pressing ? 'default' : 'outline'}
          disabled={sending}
          onClick={() => void send()}
        >
          {sending
            ? t('components.mobile.gateways.service.request.sending', 'Sending…')
            : t('components.mobile.gateways.service.request.action', 'Request more')}
        </Button>
      </div>
      {failure}
    </div>
  )
}

import { Check, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GatewayServiceAccount } from '../../../../shared/gateway/gateway-service-account'
import { KnotportSignInButton } from '../knotport-profiles/KnotportSignInProgress'
import { Button } from '../ui/button'
import { Progress } from '../ui/progress'
import { formatDataSize, nextUsageReset, planSummary } from './gateway-service-format'
import { gatewayHealthDetail, gatewayServiceName } from './gateway-service-health-copy'
import { MobileGatewayAllowance } from './MobileGatewayAllowance'
import type { GatewayService } from './use-gateway-service'
import type { GatewayServiceAccountView } from './use-gateway-service-account'
import { gatewayFailureKind, type GatewayServiceHealthKind } from './use-gateway-service-health'

const SECTIONS_CLASS =
  'divide-y divide-modal-tonal-hairline shadow-[inset_0_1px_0_var(--modal-tonal-hairline)]'

function usageNotice(
  account: GatewayServiceAccount,
  t: Translate
): { text: string; strong: boolean } | null {
  if (account.suspended) {
    return {
      strong: true,
      text: t(
        'components.mobile.gateways.service.suspended',
        'This account is paused on the gateway. Contact support to restore it.'
      )
    }
  }
  if (account.quotaState === 'over' || account.quotaState === 'abuse') {
    return {
      strong: true,
      text: t(
        'components.mobile.gateways.service.quotaOver',
        'This month’s data is used up. The gateway still works, but slowly, until next month.'
      )
    }
  }
  if (account.quotaState === 'soft') {
    return {
      strong: false,
      text: t('components.mobile.gateways.service.quotaSoft', 'Most of this month’s data is used.')
    }
  }
  if (account.degraded) {
    return {
      strong: false,
      text: t(
        'components.mobile.gateways.service.degraded',
        'The gateway is busy right now, so connections may be slower for a while.'
      )
    }
  }
  return null
}

/** What stands in the way of the service, with the one thing that helps, if anything does. */
function ServiceObstacle({
  kind,
  gateway,
  onRetry,
  onEditCredentials
}: {
  kind: GatewayServiceHealthKind
  gateway: string
  onRetry: () => void
  onEditCredentials: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const retries =
    kind === 'offline' ||
    kind === 'unreachable' ||
    kind === 'rate-limited' ||
    kind === 'device-unconfirmed'
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 basis-56 text-[13px] leading-relaxed text-muted-foreground">
        {gatewayHealthDetail(kind, gateway, t)}
      </p>
      {kind === 'sign-in' ? (
        <KnotportSignInButton size="sm" onConnected={onRetry}>
          {t('components.mobile.gateways.service.signInButton', 'Sign in')}
        </KnotportSignInButton>
      ) : kind === 'key-rejected' ? (
        <Button type="button" variant="outline" size="sm" onClick={onEditCredentials}>
          {t('components.mobile.gateways.service.updateKey', 'Update key')}
        </Button>
      ) : retries ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="size-3.5" aria-hidden />
          {t('components.mobile.gateways.service.retry', 'Try again')}
        </Button>
      ) : null}
    </div>
  )
}

const SLOW_READ_MS = 3_000

/** Holds the room the plan will take, and admits it when the answer is slow. */
function PlanLoading(): React.JSX.Element {
  const t = useTranslate()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_READ_MS)
    return () => clearTimeout(timer)
  }, [])
  const bar = 'rounded bg-modal-tonal-surface-active'
  return (
    <div className={SECTIONS_CLASS} role="status">
      <div className="space-y-3 py-3.5">
        <div className={cn(bar, 'h-3 w-24')} aria-hidden="true" />
        <div className={cn(bar, 'h-1.5 w-full')} aria-hidden="true" />
        <div className={cn(bar, 'h-3 w-44')} aria-hidden="true" />
        <p className={slow ? 'text-xs text-muted-foreground' : 'sr-only'}>
          {slow
            ? t('components.mobile.gateways.service.planLoadingSlow', 'Still loading…')
            : t('components.mobile.gateways.service.planLoading', 'Loading your plan…')}
        </p>
      </div>
    </div>
  )
}

/** Other plans, only where the service sells a larger one. */
function PlansOnSale({ account }: { account: GatewayServiceAccount }): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { plan, upgradeUrl } = account
  const plans = account.plans.filter((entry) => entry.listed || entry.id === plan.id)
  if (upgradeUrl === null || !plans.some((entry) => entry.monthlyBytes > plan.monthlyBytes)) {
    return null
  }
  return (
    <section className="space-y-1 py-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">
          {t('components.mobile.gateways.service.plansTitle', 'Plans')}
        </h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void window.api.shell.openUrl(upgradeUrl).catch(() => undefined)}
        >
          {t('components.mobile.gateways.service.upgrade', 'Upgrade')}
        </Button>
      </div>
      <ul>
        {plans.map((entry) => (
          <li key={entry.id} className="flex items-baseline gap-2 py-1 text-xs">
            <span className="font-medium">{entry.name}</span>
            <span className="min-w-0 flex-1 text-muted-foreground">
              {planSummary(entry, locale, t)}
              {entry.priceLabel ? ` · ${entry.priceLabel}` : ''}
            </span>
            {entry.id === plan.id ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground">
                <Check className="size-3.5" aria-hidden />
                {t('components.mobile.gateways.service.currentPlan', 'Current')}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The account's plan at the gateway service: what is used, what it allows, and asking for more. */
export function MobileGatewayServicePlan({
  kind,
  service,
  view,
  onEditCredentials
}: {
  kind: GatewayServiceHealthKind
  service: GatewayService
  view: GatewayServiceAccountView
  onEditCredentials: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { loading, result } = view
  const [resetsAt] = useState(() => nextUsageReset(Date.now()))
  const gateway = gatewayServiceName(service.official, t)

  if (kind === 'blocked' || kind === 'sign-in') {
    return (
      <ServiceObstacle
        kind={kind}
        gateway={gateway}
        onRetry={view.refresh}
        onEditCredentials={onEditCredentials}
      />
    )
  }
  if (result === null || (loading && !result.ok)) {
    return <PlanLoading />
  }
  if (!result.ok) {
    // The connection may be up while the plan is not readable, so this follows the read itself.
    return (
      <ServiceObstacle
        kind={gatewayFailureKind(result.reason, service.official)}
        gateway={gateway}
        onRetry={view.refresh}
        onEditCredentials={onEditCredentials}
      />
    )
  }

  const { account } = result
  const { plan, moreRequest } = account
  const share = plan.monthlyBytes > 0 ? account.monthUsedBytes / plan.monthlyBytes : 0
  // Once the person has asked, the limit is known and answered for; it stops calling for attention.
  const asked =
    moreRequest?.status === 'pending' ||
    (moreRequest?.status === 'declined' && !account.canRequestMore)
  const notice = moreRequest?.status === 'pending' ? null : usageNotice(account, t)
  const limitCalls = account.computerLimitReached && !asked
  const computers = t('components.mobile.gateways.service.computersOf', '{{used}} of {{total}}', {
    used: account.computers,
    total: plan.maxComputers
  })
  const day = (time: number, timeZone?: string): string =>
    new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone }).format(time)

  return (
    <div className={SECTIONS_CLASS} data-testid="gateway-service-plan">
      <section className="space-y-2 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[13px] font-medium">
            {t('components.mobile.gateways.service.planName', '{{plan}} plan', {
              plan: plan.name
            })}
            {plan.priceLabel ? (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {plan.priceLabel}
              </span>
            ) : null}
          </p>
          <span className="text-xs text-muted-foreground">
            {t('components.mobile.gateways.service.resets', 'Resets {{date}}', {
              date: day(resetsAt, 'UTC')
            })}
          </span>
        </div>
        <Progress
          value={Math.min(100, Math.round(share * 100))}
          className="h-1.5"
          tone={share >= 1 ? 'destructive' : 'default'}
          aria-label={t('components.mobile.gateways.service.usageLabel', 'Data used this month')}
        />
        <p className="text-xs text-muted-foreground">
          {t('components.mobile.gateways.service.usage', '{{used}} of {{total}} used this month', {
            used: formatDataSize(account.monthUsedBytes, locale),
            total: formatDataSize(plan.monthlyBytes, locale)
          })}
        </p>
        {notice ? (
          <p
            className={cn(
              'text-xs leading-relaxed',
              notice.strong ? 'text-destructive' : 'text-muted-foreground'
            )}
            role="status"
          >
            {notice.text}
          </p>
        ) : null}
      </section>
      <dl className="space-y-1.5 py-3 text-[13px]">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">
            {t('components.mobile.gateways.service.computers', 'Computers')}
          </dt>
          <dd className={cn('font-medium', limitCalls && 'text-destructive')}>
            {limitCalls
              ? t(
                  'components.mobile.gateways.service.computersLimit',
                  '{{usage}} · Plan limit reached',
                  { usage: computers }
                )
              : computers}
          </dd>
        </div>
        {account.planExpiresAt !== null ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">
              {t('components.mobile.gateways.service.planEnds', 'Plan ends')}
            </dt>
            <dd className="font-medium">
              {new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
                account.planExpiresAt
              )}
            </dd>
          </div>
        ) : null}
      </dl>
      <MobileGatewayAllowance account={account} onStale={view.refresh} />
      <PlansOnSale account={account} />
    </div>
  )
}

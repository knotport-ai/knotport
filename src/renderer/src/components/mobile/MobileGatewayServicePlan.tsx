import { Check, RefreshCw } from 'lucide-react'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  GatewayServiceAccount,
  GatewayServiceAccountFailureReason
} from '../../../../shared/gateway/gateway-service-account'
import { KnotportSignInButton } from '../knotport-profiles/KnotportSignInProgress'
import { Button } from '../ui/button'
import { Progress } from '../ui/progress'
import { formatDataSize, planSummary } from './gateway-service-format'
import type { GatewayServiceAccountView } from './use-gateway-service-account'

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
        'This month’s data is used up. The gateway still works, but slowly, until next month or an upgrade.'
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

function failureMessage(reason: GatewayServiceAccountFailureReason, t: Translate): string {
  switch (reason) {
    case 'signed-out':
      return t(
        'components.mobile.gateways.service.planSignIn',
        'Sign in to your Knotport account to use the gateway and see your plan.'
      )
    case 'gateway-unauthorized':
      return t(
        'components.mobile.gateways.service.planGatewayUnauthorized',
        'The gateway rejected this computer’s credentials. Check the gateway key from your operator.'
      )
    case 'device-unconfirmed':
      return t(
        'components.mobile.gateways.service.planDeviceUnconfirmed',
        'Confirm this computer’s sign-in on your Knotport account before using the gateway.'
      )
    case 'forbidden':
      return t(
        'components.mobile.gateways.service.planForbidden',
        'This account isn’t allowed to use the gateway.'
      )
    case 'rate-limited':
      return t(
        'components.mobile.gateways.service.planRateLimited',
        'The gateway is busy right now. Try again in a minute.'
      )
    case 'off':
    case 'not-available':
    case 'offline':
    case 'unreachable':
      return t(
        'components.mobile.gateways.service.planUnavailable',
        'Your plan couldn’t be loaded. The gateway may be unreachable for a moment.'
      )
  }
}

/** The account's plan at the gateway service: what is used, what it allows, and what else is on offer. */
export function MobileGatewayServicePlan({
  view,
  onEditCredentials
}: {
  view: GatewayServiceAccountView
  onEditCredentials?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { loading, result } = view

  if (result === null || (loading && !result.ok)) {
    return (
      <p className="rounded-lg bg-settings-control px-3 py-3 text-xs text-muted-foreground">
        {t('components.mobile.gateways.service.planLoading', 'Loading your plan…')}
      </p>
    )
  }
  if (!result.ok) {
    return (
      <div className="flex items-center gap-3 rounded-lg bg-settings-control px-3 py-3">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
          {failureMessage(result.reason, t)}
        </p>
        {result.reason === 'signed-out' ? (
          <KnotportSignInButton size="sm" onConnected={view.refresh}>
            {t('components.mobile.gateways.service.signInButton', 'Sign in')}
          </KnotportSignInButton>
        ) : result.reason === 'gateway-unauthorized' && onEditCredentials ? (
          <Button type="button" variant="outline" size="sm" onClick={onEditCredentials}>
            {t('components.mobile.gateways.service.updateKey', 'Update key')}
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={view.refresh}>
            <RefreshCw className="size-3.5" aria-hidden />
            {t('components.mobile.gateways.service.retry', 'Try again')}
          </Button>
        )}
      </div>
    )
  }

  const { account } = result
  const { plan } = account
  const share = plan.monthlyBytes > 0 ? account.monthUsedBytes / plan.monthlyBytes : 0
  const notice = usageNotice(account, t)
  const others = account.plans.filter((entry) => entry.id !== plan.id)
  const upgrades = others.filter((entry) => entry.monthlyBytes > plan.monthlyBytes)
  const upgradeUrl = account.upgradeUrl

  return (
    <div className="space-y-3">
      <section
        className="space-y-2.5 rounded-lg bg-settings-control px-3 py-3"
        data-testid="gateway-service-plan"
      >
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium">
            {t('components.mobile.gateways.service.planName', '{{plan}} plan', {
              plan: plan.name
            })}
          </p>
          {plan.priceLabel ? (
            <span className="text-xs text-muted-foreground">{plan.priceLabel}</span>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Progress
            value={Math.min(100, Math.round(share * 100))}
            className={cn(
              'h-1.5',
              share >= 1 && '[&>[data-slot=progress-indicator]]:bg-destructive'
            )}
            aria-label={t('components.mobile.gateways.service.usageLabel', 'Data used this month')}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              'components.mobile.gateways.service.usage',
              '{{used}} of {{total}} used this month',
              {
                used: formatDataSize(account.monthUsedBytes, locale),
                total: formatDataSize(plan.monthlyBytes, locale)
              }
            )}
          </p>
        </div>
        <dl className="text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">
              {t('components.mobile.gateways.service.computers', 'Computers')}
            </dt>
            <dd>
              {t('components.mobile.gateways.service.computersOf', '{{used}} of {{total}}', {
                used: account.computers,
                total: plan.maxComputers
              })}
            </dd>
          </div>
        </dl>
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

      {others.length > 0 ? (
        <section className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">
            {t('components.mobile.gateways.service.plansTitle', 'Plans')}
          </h3>
          <ul className="divide-y divide-border/50 overflow-hidden rounded-lg bg-settings-control">
            {account.plans.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
                    {entry.name}
                    {entry.priceLabel ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        {entry.priceLabel}
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {planSummary(entry, locale, t)}
                  </p>
                </div>
                {entry.id === plan.id ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    <Check className="size-3.5" aria-hidden />
                    {t('components.mobile.gateways.service.currentPlan', 'Current')}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {upgrades.length > 0 ? (
            upgradeUrl !== null ? (
              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-xs text-muted-foreground">
                  {t(
                    'components.mobile.gateways.service.upgradeHint',
                    'Need more data or more computers?'
                  )}
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void window.api.shell.openUrl(upgradeUrl).catch(() => undefined)}
                >
                  {t('components.mobile.gateways.service.upgrade', 'Upgrade')}
                </Button>
              </div>
            ) : (
              <p className="pt-1 text-xs text-muted-foreground">
                {t(
                  'components.mobile.gateways.service.upgradeSoon',
                  'Paid plans aren’t on sale yet. You’ll be able to upgrade here.'
                )}
              </p>
            )
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

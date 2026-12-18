import React from 'react'
import { Card } from '@/components/ui/card'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { useTranslate } from '@/i18n/use-translate'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { isClaudeLiveSessionWaiting } from '../../../../../shared/agent-usage/status-copy/usage-waiting-for-cli'
import { ProviderIcon, ProviderPanel } from '../usage/provider-usage-panel'
import { formatTimeAgo } from '../usage/usage-reset-caption'
import { UsageDisplayToggle } from '../usage/usage-meter'

export function ProviderIdentityCard({
  p,
  accountLabel,
  footer,
  usageSignInHint,
  statusContent,
  usagePercentageDisplay,
  inMenu = false,
  compact = false,
  showAccount = true
}: {
  p: ProviderRateLimits
  accountLabel?: string
  statusContent?: React.ReactNode
  footer?: React.ReactNode
  usageSignInHint?: string
  usagePercentageDisplay: UsagePercentageDisplay
  /** Inside a dropdown, the Used/Left toggle must be a menu item to stay keyboard reachable. */
  inMenu?: boolean
  compact?: boolean
  showAccount?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const displayToggle = (
    <UsageDisplayToggle
      asMenuItem={inMenu}
      className={compact ? 'shrink-0 whitespace-nowrap' : undefined}
    />
  )
  const accountContent = (
    <>
      {showAccount ? (
        <div
          className={
            compact
              ? 'flex min-h-8 items-center justify-between gap-2'
              : 'flex items-center justify-between gap-2'
          }
        >
          <div
            className={
              compact
                ? 'min-w-0 wrap-anywhere py-1 font-medium'
                : 'min-h-5 min-w-0 truncate text-sm font-medium'
            }
            title={accountLabel}
          >
            {accountLabel}
          </div>
          {usageSignInHint ? null : displayToggle}
        </div>
      ) : null}
      {statusContent ?? (
        <ProviderPanel
          p={p}
          embedded
          compact={compact}
          showResetCredits={!showAccount}
          headerAction={showAccount ? undefined : displayToggle}
          usageSignInHint={usageSignInHint}
          usagePercentageDisplay={usagePercentageDisplay}
        />
      )}
      {footer}
    </>
  )
  return (
    <div className={compact ? 'w-full text-[12.5px] leading-4' : 'w-full space-y-2 text-xs'}>
      <div
        className={
          compact
            ? 'flex min-h-9 items-center justify-between gap-2'
            : 'flex items-center justify-between gap-2'
        }
      >
        <div
          className={
            compact
              ? 'flex shrink-0 items-center gap-1.5 font-semibold'
              : 'flex items-center gap-1.5 text-sm font-medium'
          }
        >
          <ProviderIcon provider={p.provider} />
          {getProviderDisplayName(p.provider)}
        </div>
        <span
          className={
            compact
              ? 'min-w-0 wrap-anywhere text-right text-2xs text-muted-foreground'
              : 'shrink-0 text-muted-foreground'
          }
        >
          {p.updatedAt && !isClaudeLiveSessionWaiting(p)
            ? t('auto.components.status.bar.tooltip.updatedAgo', 'Updated {{time}}', {
                time: formatTimeAgo(p.updatedAt, t)
              })
            : t('auto.components.status.bar.tooltip.notYetUpdated', 'Not yet updated')}
        </span>
      </div>
      {compact ? (
        accountContent
      ) : (
        <Card size="sm">
          <div className="space-y-3 px-2.5">{accountContent}</div>
        </Card>
      )}
    </div>
  )
}

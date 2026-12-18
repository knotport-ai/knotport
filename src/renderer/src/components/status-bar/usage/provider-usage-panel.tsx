import { formatResetDuration } from '../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { ClaudeIcon, MiniMaxIcon, OpenAIIcon, OpenCodeGoIcon } from '../accounts/provider-icons'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { Translate } from '@/i18n/use-translate'
import {
  getProviderDisplayName,
  hasUsageData
} from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { isCodexUsageSignInRequired } from '../../../../../shared/agent-accounts/codex/codex-auth-errors'
import { formatRateLimitUserFacingError } from '../../../../../shared/agent-usage/status-copy/rate-limit-user-facing-error'
import {
  formatKimiSessionExpired,
  isClaudeLiveSessionWaiting,
  getProviderUsageErrorMessage,
  getProviderUsageStatusLabel
} from '../../../../../shared/agent-usage/status-copy/usage-error-copy'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import { recomputeOn } from '@/lib/recompute-on'
import { ProviderExtraUsageSection } from './provider-extra-usage-section'
import { PrepaidBalanceDetails } from './PrepaidBalanceDetails'
import { formatResetsInCaption, formatTimeAgo } from './usage-reset-caption'
import { getUsageRosterRowState } from './usage-roster-row-state'
import { getWindowSections } from './usage-headline-sections'

import { UsageBar, UsageValue } from './usage-meter'

export function formatResetCreditExpiry(
  expiresAt: number | null | undefined,
  count: number,
  t: Translate = translate
): string | null {
  if (!expiresAt) {
    return null
  }
  const duration = formatResetDuration(expiresAt - Date.now())
  if (duration === 'now') {
    return count > 1
      ? t('auto.components.status.bar.tooltip.7ec6e030a0', 'Next expires now')
      : t('auto.components.status.bar.tooltip.d1e442a9e5', 'Expires now')
  }
  return count > 1
    ? t('auto.components.status.bar.tooltip.6cf9eaed10', 'Next expires in {{value0}}', {
        value0: duration
      })
    : t('auto.components.status.bar.tooltip.20ad66aed1', 'Expires in {{value0}}', {
        value0: duration
      })
}

const AGENT_ICON_PROVIDERS = [
  'gemini',
  'kimi',
  'antigravity',
  'grok',
  'zcode',
  'muse',
  'cursor',
  'copilot'
] as const

export function ProviderIcon({
  provider,
  size = 13
}: {
  provider: string
  size?: number
}): React.JSX.Element {
  if (provider === 'codex') {
    return <OpenAIIcon size={size} />
  }
  if (provider === 'opencode-go') {
    return <OpenCodeGoIcon size={size} />
  }
  if (provider === 'minimax') {
    return <MiniMaxIcon size={size} />
  }
  if (provider === 'deepseek') {
    return <AgentIcon agent="dsh" size={size} />
  }
  const agent = AGENT_ICON_PROVIDERS.find((entry) => entry === provider)
  if (agent) {
    return <AgentIcon agent={agent} size={size} />
  }
  return <ClaudeIcon size={size} />
}

function ErrorMessage({
  message,
  label,
  detail,
  stale = false,
  inverted = false
}: {
  message: string
  label?: string
  /** Raw provider error, kept as a hover detail when the message replaces it. */
  detail?: string
  /** When true, prior data is still visible — show a softer "refresh failed" label. */
  stale?: boolean
  inverted?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const labelClass = inverted ? 'text-background/80' : 'text-foreground/85'
  const detailClass = inverted ? 'text-background/55' : 'text-muted-foreground'
  const genericRefreshLabel = t('auto.components.status.bar.tooltip.e740f92596', 'Refresh failed')
  const staleRefreshLabel = t(
    'auto.components.status.bar.tooltip.a9a318b7a3',
    'Refresh failed — showing cached data'
  )
  const resolvedLabel =
    stale && (!label || label === genericRefreshLabel)
      ? staleRefreshLabel
      : (label ?? genericRefreshLabel)

  return (
    <div className="space-y-0.5" title={detail}>
      <div className={`text-[11px] font-medium ${labelClass}`}>{resolvedLabel}</div>
      {message !== resolvedLabel ? <div className={detailClass}>{message}</div> : null}
    </div>
  )
}

function ProviderRateLimitWindowSection({
  window,
  label,
  textClass,
  mutedClass,
  emptyBarClass,
  usagePercentageDisplay,
  now,
  compact
}: {
  window: RateLimitWindow | null
  label: string
  textClass: string
  mutedClass: string
  emptyBarClass: string
  usagePercentageDisplay: UsagePercentageDisplay
  now: number
  compact: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  if (!window) {
    return null
  }
  const caption = formatResetsInCaption(window.resetsAt, now, intlLocale, t)

  const rowClass = compact ? 'min-h-7 items-center py-1' : 'items-baseline'
  const labelClass = `${compact ? 'font-medium' : 'font-semibold'} ${textClass}`
  const captionClass = compact ? `text-2xs ${mutedClass}` : mutedClass

  return (
    <div className={compact ? 'pb-1' : 'space-y-1.5'} data-usage-window={label}>
      <div className={`flex justify-between gap-2 ${rowClass}`}>
        <span className={compact ? 'min-w-0 wrap-anywhere' : 'min-w-0 truncate'}>
          <span className={labelClass}>{label}</span>
          {caption ? <span className={captionClass}>{` · ${caption}`}</span> : null}
        </span>
        <UsageValue
          usedPercent={window.usedPercent}
          display={usagePercentageDisplay}
          className={`shrink-0 font-semibold ${textClass}`}
        />
      </div>
      {/* Why: fill follows the selected percentage; only this card colors it by consumption. */}
      <UsageBar
        usedPercent={window.usedPercent}
        display={usagePercentageDisplay}
        tone="health"
        className={compact ? 'h-1 w-full' : 'h-[6px] w-full'}
        trackClassName={emptyBarClass}
      />
    </div>
  )
}

export function ProviderPanel({
  p,
  inverted = false,
  className,
  showResetCredits = true,
  usagePercentageDisplay = 'used',
  embedded = false,
  compact = false,
  headerAction,
  usageSignInHint
}: {
  p: ProviderRateLimits | null
  inverted?: boolean
  className?: string
  showResetCredits?: boolean
  usagePercentageDisplay?: UsagePercentageDisplay
  /** Inside an account card that already names the provider; tracks must contrast with the card. */
  embedded?: boolean
  compact?: boolean
  /** Rendered at the right of the provider name line, e.g. the Used/Left column toggle. */
  headerAction?: React.ReactNode
  usageSignInHint?: string
}): React.JSX.Element {
  const t = useTranslate()
  const signInRequired = p?.status === 'error' && isCodexUsageSignInRequired(p)
  const windowSections = p && !signInRequired ? getWindowSections(p, t) : []
  const now = useResetCountdownClock(windowSections.map((section) => section.window?.resetsAt))
  const textClass = inverted ? 'text-background' : 'text-foreground'
  const mutedClass = inverted ? 'text-background/60' : 'text-muted-foreground'
  const faintClass = inverted ? 'text-background/50' : 'text-muted-foreground/80'
  const dividerClass = inverted ? 'border-background/15' : 'border-border/70'
  const emptyBarClass = inverted ? 'bg-background/20' : embedded ? 'bg-foreground/10' : 'bg-muted'

  if (!p) {
    return (
      <span className={`text-xs ${mutedClass}`}>
        {t('auto.components.status.bar.tooltip.6d6df77f41', 'No data available')}
      </span>
    )
  }

  const name = getProviderDisplayName(p.provider)

  if (p.status === 'unavailable') {
    return (
      <div className={`text-xs ${className ?? 'w-full'}`}>
        {embedded ? null : (
          <div className={`flex items-center gap-1.5 font-medium ${textClass}`}>
            <ProviderIcon provider={p.provider} />
            {name}
          </div>
        )}
        <div
          className={
            compact ? `flex min-h-7 items-center wrap-anywhere pb-1 ${mutedClass}` : mutedClass
          }
        >
          {isClaudeLiveSessionWaiting(p)
            ? getProviderUsageErrorMessage(p, t)
            : formatRateLimitUserFacingError(p.error, t) ||
              t('auto.components.status.bar.tooltip.1292d4f2ee', 'Unavailable')}
        </div>
      </div>
    )
  }

  if (p.status === 'error' && (signInRequired || !hasUsageData(p))) {
    return (
      <div className={`text-xs ${className ?? 'w-full'}`}>
        {embedded ? null : (
          <div className={`flex items-center gap-1.5 font-medium ${textClass}`}>
            <ProviderIcon provider={p.provider} />
            {name}
          </div>
        )}
        <div className={compact ? 'wrap-anywhere py-1' : embedded ? undefined : 'mt-2'}>
          <ErrorMessage
            label={getProviderUsageStatusLabel(p, t)}
            message={usageSignInHint ?? getProviderUsageErrorMessage(p, t)}
            detail={signInRequired ? (p.error ?? undefined) : undefined}
            inverted={inverted}
          />
        </div>
      </div>
    )
  }

  const updatedAt = p.updatedAt
  // Why: both labels read Date.now(); recomputeOn ties React Compiler's cache to the clock tick.
  const updatedAgo = updatedAt
    ? t('auto.components.status.bar.tooltip.updatedAgo', 'Updated {{time}}', {
        time: recomputeOn([now], () => formatTimeAgo(updatedAt, t))
      })
    : t('auto.components.status.bar.tooltip.notYetUpdated', 'Not yet updated')
  const resetCreditCount =
    showResetCredits && p.provider === 'codex'
      ? (p.rateLimitResetCredits?.availableCount ?? null)
      : null
  const emptyStatus =
    compact && !hasUsageData(p) && !p.extraUsage && resetCreditCount === null && !p.error
      ? getUsageRosterRowState(p, false, t).statusLabel
      : null
  const resetCreditExpiry =
    resetCreditCount != null
      ? recomputeOn([now], () =>
          formatResetCreditExpiry(p.rateLimitResetCredits?.nextExpiresAt, resetCreditCount, t)
        )
      : null

  return (
    <div className={`${className ?? 'w-full'} ${compact ? 'text-xs' : 'space-y-3 text-xs'}`}>
      {!embedded || headerAction || resetCreditCount !== null ? (
        <div>
          {embedded ? (
            <div className="flex min-h-7 items-center justify-end">{headerAction}</div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className={`flex items-center gap-1.5 text-[13px] font-medium ${textClass}`}>
                  <ProviderIcon provider={p.provider} />
                  {name}
                </div>
                {headerAction}
              </div>
              <div className={faintClass}>{updatedAgo}</div>
            </>
          )}
          {resetCreditCount !== null && resetCreditCount !== undefined ? (
            <div className={mutedClass}>
              {t(
                'auto.components.status.bar.tooltip.rateLimitResetsAvailable',
                '{{count}} rate-limit resets available',
                {
                  count: resetCreditCount,
                  defaultValue_one: '{{count}} rate-limit reset available'
                }
              )}
            </div>
          ) : null}
          {resetCreditExpiry ? <div className={faintClass}>{resetCreditExpiry}</div> : null}
        </div>
      ) : null}

      {embedded ? null : <div className={`border-t ${dividerClass}`} />}

      {emptyStatus ? (
        <div className={`flex min-h-7 items-center wrap-anywhere pb-1 ${mutedClass}`}>
          {emptyStatus}
        </div>
      ) : null}
      {windowSections.map((s) => (
        <ProviderRateLimitWindowSection
          key={s.label}
          window={s.window}
          label={s.label}
          textClass={textClass}
          mutedClass={mutedClass}
          emptyBarClass={emptyBarClass}
          usagePercentageDisplay={usagePercentageDisplay}
          now={now}
          compact={compact}
        />
      ))}

      {p.extraUsage ? (
        <ProviderExtraUsageSection
          balance={p.extraUsage}
          provider={p.provider}
          compact={compact}
          textClass={textClass}
          mutedClass={mutedClass}
          faintClass={faintClass}
          emptyBarClass={emptyBarClass}
          usagePercentageDisplay={usagePercentageDisplay}
        />
      ) : null}

      {p.prepaidBalance ? (
        <PrepaidBalanceDetails
          balance={p.prepaidBalance}
          compact={compact}
          textClass={textClass}
          mutedClass={mutedClass}
          faintClass={faintClass}
        />
      ) : null}

      {p.error ? (
        <ErrorMessage
          label={
            p.provider === 'deepseek' && p.usageMetadata?.failureKind === 'stale-token'
              ? getProviderUsageStatusLabel(p, t)
              : undefined
          }
          message={
            formatKimiSessionExpired(p, t) ??
            (p.provider === 'deepseek' && p.usageMetadata?.failureKind === 'stale-token'
              ? getProviderUsageErrorMessage(p, t)
              : p.error)
          }
          stale={hasUsageData(p)}
          inverted={inverted}
        />
      ) : null}
    </div>
  )
}

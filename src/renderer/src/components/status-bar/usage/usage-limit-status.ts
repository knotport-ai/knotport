import { isUsageReadingLimited } from '../../../../../shared/bots/provider-health'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { formatUsageLimitResetClock } from '../../../../../shared/agent-session/failures/agent-session-usage-limit'
import type { Translate } from '@/i18n/use-translate'

export function limitDeadlines(p: ProviderRateLimits) {
  return [
    p.liveLimit?.until,
    p.usageMetadata?.retryAtMs,
    p.usageMetadata?.failureKind === 'rate-limited' ? p.updatedAt + 300_000 : null,
    p.session?.resetsAt,
    p.weekly?.resetsAt,
    p.monthly?.resetsAt,
    ...(p.buckets ?? []).map((bucket) => bucket.resetsAt)
  ]
}

export function usageLimitTitle(p: ProviderRateLimits, now: number, t: Translate) {
  if (!isUsageReadingLimited(p, now)) {
    return undefined
  }
  const agent = getProviderDisplayName(p.provider)
  const reset =
    p.liveLimit && p.liveLimit.until > now
      ? p.liveLimit.resetsAt
      : p.provider === 'antigravity' && p.buckets && p.buckets.length > 0
        ? earliestExhaustedBucketReset(p.buckets, now)
        : Math.max(
            0,
            ...[p.session, p.weekly, p.monthly].map((w) =>
              w && w.usedPercent >= 100 ? (w.resetsAt ?? 0) : 0
            )
          )
  return reset && reset > now
    ? t('bots.usageLimit.hitTip', '{{agent}} hit its usage limit · resets {{time}}', {
        agent,
        time: formatUsageLimitResetClock(reset)
      })
    : t('statusBar.limit.reached', '{{agent}} at limit', { agent })
}

function earliestExhaustedBucketReset(
  buckets: NonNullable<ProviderRateLimits['buckets']>,
  now: number
): number {
  let earliest = 0
  for (const bucket of buckets) {
    if (
      bucket.usedPercent >= 100 &&
      typeof bucket.resetsAt === 'number' &&
      Number.isFinite(bucket.resetsAt) &&
      bucket.resetsAt > now &&
      (earliest === 0 || bucket.resetsAt < earliest)
    ) {
      earliest = bucket.resetsAt
    }
  }
  return earliest
}

import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  formatRateLimitWindowChipLabel,
  formatWindowLabel
} from './rate-limit-window-localized-label'
import { CURSOR_MODELS_BUCKET_NAME } from '../../../../../shared/agent-usage/rate-limits/cursor-usage-buckets'
import { COPILOT_AIC_BUCKET_NAME } from '../../../../../shared/agent-usage/rate-limits/copilot-usage-buckets'
import type {
  ProviderRateLimits,
  RateLimitBucket,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { clampUsedPercent } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import {
  createPoolGroupLabelIndex,
  isGroupedUsagePool,
  type PoolGroupLabelIndex
} from '../../../../../shared/agent-usage/display/grouped-usage-pool'
import {
  getUsageWindowSections,
  WEEKLY_WINDOW_MINUTES,
  type UsageWindowSection
} from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { USAGE_URGENT_PERCENT } from './usage-health-tone'
import { formatPoolCardLabel, formatPoolRosterLabel } from './usage-pool-label'

export function getWindowSections(
  p: ProviderRateLimits,
  t?: Translate
): { label: string; window: RateLimitWindow | null }[] {
  const poolLabels = createPoolGroupLabelIndex(p.buckets ?? [])
  return getUsageWindowSections(p).map((section) => ({
    label: getWindowSectionLabel(section, poolLabels, t),
    window: section.window
  }))
}

function getWindowSectionLabel(
  section: UsageWindowSection,
  poolLabels: PoolGroupLabelIndex,
  t: Translate = translate
): string {
  switch (section.kind) {
    case 'bucket':
      return isGroupedUsagePool(section.window)
        ? formatPoolCardLabel(section.window, poolLabels, t)
        : section.name
    case 'session':
      // Why: name the window by its length ("5h") when known, matching the roster and status bar.
      return section.window && section.window.windowMinutes > 0
        ? formatWindowLabel(section.window.windowMinutes)
        : t('auto.components.status.bar.tooltip.94038ad2fa', 'Session')
    case 'weekly':
      return t('auto.components.status.bar.tooltip.252c096536', 'Weekly')
    case 'fableWeekly':
      return t('auto.components.status.bar.tooltip.a79c64f87e', 'Fable')
    case 'monthly':
      return t('auto.components.status.bar.tooltip.7f7f208060', 'Monthly')
    case 'plan':
      return t('auto.components.status.bar.tooltip.cursor.plan', 'Plan')
    case 'mcp':
      return t('auto.components.status.bar.tooltip.zcode.mcp', 'MCP')
  }
}

// Tooltips invert the theme; use background text tokens for legible primary and secondary content.

export type UsageSection = {
  label: string
  window: RateLimitWindow
  /** True when the window aggregates multiple overall buckets. */
  isAggregate?: boolean
}

// Drop null and missing windows from partial/rehydrated snapshots before reading percentages.
export function usedSections(p: ProviderRateLimits, t?: Translate): UsageSection[] {
  return getWindowSections(p, t).filter(
    (s): s is UsageSection => s.window !== null && s.window !== undefined
  )
}

/** Windows that limit one model or tool (Fable, ZCode MCP), never the provider's ordinary requests. */
export function isScopedUsageWindow(p: ProviderRateLimits, window: RateLimitWindow): boolean {
  return window === p.fableWeekly || (p.provider === 'zcode' && window === p.monthly)
}

/** Overall primary consumption for sorting; -1 when only scoped windows were read. */
export function providerPrimaryMaxUsed(p: ProviderRateLimits, t?: Translate): number {
  const headline = getUsageHeadlineSection(p, t, 'primary')
  return headline ? clampUsedPercent(headline.window.usedPercent) : -1
}

export type ShortUsageLabelContext = {
  poolLabels?: PoolGroupLabelIndex
  bucketNames?: ReadonlySet<string>
}

// Buckets (Gemini Flash/Pro) keep their model name; windows use their duration.
export function shortUsageLabel(
  p: ProviderRateLimits,
  section: UsageSection,
  useRemainingDuration = false,
  t?: Translate,
  poolContext?: ShortUsageLabelContext
): string {
  if (isGroupedUsagePool(section.window)) {
    return formatPoolRosterLabel(section.window, poolContext?.poolLabels ?? p.buckets ?? [], t)
  }
  if (
    poolContext?.bucketNames
      ? poolContext.bucketNames.has(section.label)
      : p.buckets?.some((b) => b.name === section.label)
  ) {
    return section.label
  }
  // Distinguish Fable from the other weekly window instead of rendering two wk labels.
  if (section.window === p.fableWeekly) {
    return 'Fable'
  }
  if (p.provider === 'zcode' && section.window === p.monthly) {
    return section.label
  }
  return useRemainingDuration
    ? formatRateLimitWindowChipLabel(section.window)
    : formatWindowLabel(section.window.windowMinutes)
}

/**
 * Which windows a headline may come from. 'primary' (roster, account rows) skips Fable/MCP so they
 * never stand in for a missing primary reading; 'all' (status bar) falls back to scoped windows
 * only when no primary overall quota exists.
 */
export type UsageHeadlineScope = 'primary' | 'all'

function isValidResetTimestamp(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/**
 * Compute an overall total summary across a grouped-pool provider's broadest quota buckets,
 * ignoring shorter local sub-windows (5h).
 * Because providers report only per-pool fractions (no shared denominator), pools are combined
 * as an equal-weight mean; 100% is reserved for full exhaustion across every overall pool.
 */
function aggregateOverallBuckets(
  buckets: readonly RateLimitBucket[],
  t: Translate = translate
): UsageSection | null {
  if (buckets.length === 0) {
    return null
  }
  const maxWindowMinutes = buckets.reduce((max, bucket) => Math.max(max, bucket.windowMinutes), 0)
  const overallBuckets =
    maxWindowMinutes > 0
      ? buckets.filter((bucket) => bucket.windowMinutes === maxWindowMinutes)
      : buckets
  const clamped = overallBuckets.map((bucket) => clampUsedPercent(bucket.usedPercent))
  const rawAverage = Math.round(clamped.reduce((sum, pct) => sum + pct, 0) / clamped.length)
  // Never show 100% (exhausted) while any overall pool still has remaining headroom.
  const usedPercent = rawAverage >= 100 && clamped.some((pct) => pct < 100) ? 99 : rawAverage

  const usedResets = overallBuckets.flatMap((bucket) =>
    clampUsedPercent(bucket.usedPercent) > 0 && isValidResetTimestamp(bucket.resetsAt)
      ? [bucket.resetsAt]
      : []
  )
  const allResets = overallBuckets.flatMap((bucket) =>
    isValidResetTimestamp(bucket.resetsAt) ? [bucket.resetsAt] : []
  )
  const resetCandidates = usedResets.length > 0 ? usedResets : allResets
  const resetsAt = resetCandidates.length > 0 ? Math.min(...resetCandidates) : null

  const label =
    maxWindowMinutes === WEEKLY_WINDOW_MINUTES
      ? t('auto.components.status.bar.tooltip.252c096536', 'Weekly')
      : maxWindowMinutes > 0
        ? formatWindowLabel(maxWindowMinutes)
        : ''

  return {
    label,
    window: {
      usedPercent,
      windowMinutes: maxWindowMinutes,
      resetsAt,
      resetDescription: overallBuckets.length === 1 ? overallBuckets[0].resetDescription : null
    },
    isAggregate: true
  }
}

/** Broadest (longest-duration) non-scoped account window: monthly > weekly > session. */
function selectOverallTimeWindow(p: ProviderRateLimits, t?: Translate): UsageSection | null {
  const candidates: { rank: number; window: RateLimitWindow }[] = []
  if (p.monthly && !isScopedUsageWindow(p, p.monthly)) {
    candidates.push({ rank: 3, window: p.monthly })
  }
  if (p.weekly && !isScopedUsageWindow(p, p.weekly)) {
    candidates.push({ rank: 2, window: p.weekly })
  }
  if (p.session && !isScopedUsageWindow(p, p.session)) {
    candidates.push({ rank: 1, window: p.session })
  }
  if (candidates.length === 0) {
    return null
  }
  const overall = candidates.reduce((best, candidate) => {
    if (candidate.window.windowMinutes !== best.window.windowMinutes) {
      return candidate.window.windowMinutes > best.window.windowMinutes ? candidate : best
    }
    return candidate.rank > best.rank ? candidate : best
  })
  return {
    label: shortUsageLabel(p, { label: '', window: overall.window }, true, t),
    window: overall.window
  }
}

/** Primary bucket for ungrouped bucket-only providers (e.g. Copilot Free Chat/Completions). */
function selectUngroupedBucketHeadline(
  p: ProviderRateLimits,
  buckets: readonly RateLimitBucket[],
  t?: Translate
): UsageSection | null {
  if (buckets.length === 0) {
    return null
  }
  const maxWindowMinutes = buckets.reduce((max, bucket) => Math.max(max, bucket.windowMinutes), 0)
  const broadest =
    maxWindowMinutes > 0
      ? buckets.filter((bucket) => bucket.windowMinutes === maxWindowMinutes)
      : buckets
  const chosen = broadest.reduce((current, candidate) =>
    clampUsedPercent(candidate.usedPercent) > clampUsedPercent(current.usedPercent)
      ? candidate
      : current
  )
  const section: UsageSection = { label: chosen.name, window: chosen }
  return { ...section, label: shortUsageLabel(p, section, true, t) }
}

/**
 * Primary quota for Compact roster rows, bottom status bar chips, and account switcher gauges.
 * Antigravity uses Gemini weekly or the first reported bucket. Other providers prefer the
 * broadest overall window.
 */
export function getUsageHeadlineSection(
  p: ProviderRateLimits,
  t?: Translate,
  scope: UsageHeadlineScope = 'primary'
): UsageSection | null {
  if (p.provider === 'cursor') {
    if (p.monthly && !isScopedUsageWindow(p, p.monthly)) {
      return {
        label: shortUsageLabel(
          p,
          {
            label: (t ?? translate)('auto.components.status.bar.tooltip.cursor.plan', 'Plan'),
            window: p.monthly
          },
          true,
          t
        ),
        window: p.monthly
      }
    }
    const cursorModels = p.buckets?.find((bucket) => bucket.name === CURSOR_MODELS_BUCKET_NAME)
    if (cursorModels) {
      const section: UsageSection = { label: cursorModels.name, window: cursorModels }
      return { ...section, label: shortUsageLabel(p, section, true, t) }
    }
  }
  if (p.provider === 'copilot') {
    const aic = p.buckets?.find((bucket) => bucket.name === COPILOT_AIC_BUCKET_NAME)
    if (aic) {
      const section: UsageSection = { label: aic.name, window: aic }
      return { ...section, label: shortUsageLabel(p, section, true, t) }
    }
  }
  if (p.buckets && p.buckets.length > 0) {
    if (p.provider === 'antigravity') {
      // The group and duration also identify Gemini weekly in older snapshots without IDs.
      const chosen =
        p.buckets.find((bucket) => bucket.id === 'gemini-weekly') ??
        p.buckets.find(
          (bucket) =>
            bucket.windowMinutes === WEEKLY_WINDOW_MINUTES &&
            /^Gemini(?: models)?(?: · Weekly)?$/i.test(bucket.group ?? bucket.name)
        ) ??
        p.buckets[0]
      return {
        label: getWindowSectionLabel(
          { kind: 'bucket', name: chosen.name, window: chosen },
          createPoolGroupLabelIndex(p.buckets),
          t
        ),
        window: chosen
      }
    }
    const maxBucketMinutes = p.buckets.reduce(
      (max, bucket) => Math.max(max, bucket.windowMinutes),
      0
    )
    const overallTimeWindow = selectOverallTimeWindow(p, t)
    if (
      overallTimeWindow &&
      overallTimeWindow.window.windowMinutes > maxBucketMinutes &&
      (maxBucketMinutes > 0 || overallTimeWindow.window === p.monthly)
    ) {
      return overallTimeWindow
    }
    if (p.buckets.some(isGroupedUsagePool)) {
      return aggregateOverallBuckets(p.buckets, t)
    }
    return selectUngroupedBucketHeadline(p, p.buckets, t)
  }
  const overall = selectOverallTimeWindow(p, t)
  if (overall) {
    return overall
  }
  return scope === 'all' ? getTopScopedSection(p, t) : null
}

/** The most-used scoped (Fable/MCP) window at or above minUsedPercent, labeled for the roster. */
export function getTopScopedSection(
  p: ProviderRateLimits,
  t?: Translate,
  minUsedPercent = 0
): UsageSection | null {
  const scoped = usedSections(p, t).filter(
    (s) =>
      isScopedUsageWindow(p, s.window) && clampUsedPercent(s.window.usedPercent) >= minUsedPercent
  )
  if (scoped.length === 0) {
    return null
  }
  const top = scoped.reduce((a, b) =>
    clampUsedPercent(b.window.usedPercent) > clampUsedPercent(a.window.usedPercent) ? b : a
  )
  return { ...top, label: shortUsageLabel(p, top, false, t) }
}

/** The most-used scoped window once it is nearly spent, so the roster can flag it beside the headline. */
export function getUrgentScopedSection(p: ProviderRateLimits, t?: Translate): UsageSection | null {
  return getTopScopedSection(p, t, USAGE_URGENT_PERCENT)
}

// Publisher Access Analytics section for published Knotport Network resources:
// 4-tile KPI row, pure React/SVG daily trend chart (7d/14d/30d), Human vs Bot breakdown,
// and sanitized recent activity log.
import { BarChart3, Bot, Eye, Globe, Loader2, Search, Sparkles, User, Users } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  AccessActorKind,
  AccessEventKind,
  ResourceAnalytics,
  ResourceAnalyticsDailyBucket
} from '../../../../shared/ucp/ucp-wire'

export type AnalyticsWindowDays = 7 | 14 | 30

export type ResourceAnalyticsSectionProps = {
  analytics: ResourceAnalytics | null
  days: AnalyticsWindowDays
  onDaysChange: (days: AnalyticsWindowDays) => void
  loading: boolean
  error: string | null
  onRetry?: () => void
}

const DAY_OPTIONS: readonly AnalyticsWindowDays[] = [7, 14, 30]

function formatRelativeTime(iso: string, t: Translate): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) {
    return ''
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1_000))
  if (diffSec < 60) {
    return t('ucp.analytics.justNow', 'Just now')
  }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) {
    return t('ucp.analytics.minutesAgo', '{{count}}m ago', { count: diffMin })
  }
  const diffHr = Math.floor(diffMin / 60)
  return diffHr < 24
    ? t('ucp.analytics.hoursAgo', '{{count}}h ago', { count: diffHr })
    : t('ucp.analytics.daysAgo', '{{count}}d ago', { count: Math.floor(diffHr / 24) })
}

function getEventKindLabel(kind: AccessEventKind, t: Translate): string {
  const labels: Record<AccessEventKind, string> = {
    view: t('ucp.analytics.eventView', 'View'),
    discover: t('ucp.analytics.eventDiscover', 'Search impression'),
    domain_hit: t('ucp.analytics.eventDomainHit', 'Custom domain'),
    invoke: t('ucp.analytics.eventInvoke', 'Agent call')
  }
  return labels[kind]
}

function getActorKindLabel(actor: AccessActorKind, t: Translate): string {
  const labels: Record<AccessActorKind, string> = {
    human: t('ucp.analytics.actorHuman', 'Human'),
    bot: t('ucp.analytics.actorBot', 'Bot / Agent'),
    anonymous: t('ucp.analytics.actorAnonymous', 'Visitor')
  }
  return labels[actor]
}

function formatShortDay(dateStr: string): string {
  const parts = dateStr.split('-')
  return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : dateStr
}

function AnalyticsTrendChart({
  daily,
  t
}: {
  daily: readonly ResourceAnalyticsDailyBucket[]
  t: Translate
}): React.JSX.Element {
  const maxVal = Math.max(
    1,
    ...daily.map((d) => Math.max(d.views + d.invocations, d.search_appearances))
  )
  const chartWidth = 360
  const chartHeight = 76
  const padX = 4
  const padTop = 6
  const padBottom = 16
  const usableH = chartHeight - padTop - padBottom
  const count = Math.max(1, daily.length)
  const slotW = (chartWidth - padX * 2) / count
  const barW = Math.max(3, Math.min(14, slotW * 0.62))

  const labelStep = count <= 7 ? 1 : count <= 14 ? 3 : 6

  return (
    <div
      data-ucp-analytics-chart=""
      className="rounded-md border border-border bg-muted/20 px-2.5 pt-2 pb-1.5"
    >
      <div className="mb-1 flex items-center justify-between gap-2 text-2xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {t('ucp.analytics.dailyTrend', 'Daily activity')}
        </span>
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-1.5 rounded-full bg-foreground" aria-hidden />
            {t('ucp.analytics.legendViews', 'Views & calls')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block size-1.5 rounded-full bg-muted-foreground/45"
              aria-hidden
            />
            {t('ucp.analytics.legendImpressions', 'Impressions')}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        className="h-[80px] w-full overflow-visible"
        role="img"
        aria-label={t('ucp.analytics.trendAria', 'Daily views and search impressions trend')}
      >
        <line
          x1={padX}
          y1={chartHeight - padBottom}
          x2={chartWidth - padX}
          y2={chartHeight - padBottom}
          stroke="var(--border)"
          strokeWidth={1}
        />
        {daily.map((bucket, idx) => {
          const cx = padX + idx * slotW + slotW / 2
          const primaryTotal = bucket.views + bucket.invocations
          const primaryH = primaryTotal > 0 ? Math.max(2, (primaryTotal / maxVal) * usableH) : 0
          const imprH =
            bucket.search_appearances > 0
              ? Math.max(2, (bucket.search_appearances / maxVal) * usableH)
              : 0
          const showLabel = idx === 0 || idx === daily.length - 1 || idx % labelStep === 0

          return (
            <g key={bucket.date}>
              <title>
                {t(
                  'ucp.analytics.dailySummary',
                  '{{date}}: {{views}} views, {{impressions}} impressions, {{calls}} calls',
                  {
                    date: bucket.date,
                    views: bucket.views,
                    impressions: bucket.search_appearances,
                    calls: bucket.invocations
                  }
                )}
              </title>
              {imprH > 0 ? (
                <rect
                  x={cx - barW / 2}
                  y={chartHeight - padBottom - imprH}
                  width={barW}
                  height={imprH}
                  rx={1.5}
                  fill="var(--muted-foreground)"
                  opacity={0.28}
                />
              ) : null}
              {primaryH > 0 ? (
                <rect
                  x={cx - barW / 2}
                  y={chartHeight - padBottom - primaryH}
                  width={barW}
                  height={primaryH}
                  rx={1.5}
                  fill="var(--foreground)"
                  opacity={0.85}
                />
              ) : null}
              {showLabel ? (
                <text
                  x={cx}
                  y={chartHeight - 3}
                  textAnchor="middle"
                  fontSize="8.5"
                  fill="var(--muted-foreground)"
                >
                  {formatShortDay(bucket.date)}
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export function ResourceAnalyticsSection({
  analytics,
  days,
  onDaysChange,
  loading,
  error,
  onRetry
}: ResourceAnalyticsSectionProps): React.JSX.Element {
  const t = useTranslate()

  const summary = analytics?.summary
  const totalActorEvents =
    (summary?.human_views ?? 0) + (summary?.bot_views ?? 0) + (summary?.anonymous_views ?? 0)
  const hasAnyActivity =
    analytics !== null &&
    (summary!.total_views > 0 ||
      summary!.search_appearances > 0 ||
      summary!.agent_calls > 0 ||
      analytics.recent_events.length > 0)

  return (
    <section
      data-ucp-analytics-section=""
      className="flex flex-col gap-2.5 border-t border-border pt-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <BarChart3 className="size-3.5 text-muted-foreground" aria-hidden />
          <span>{t('ucp.analytics.heading', 'Access analytics')}</span>
        </div>

        <div
          className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
          role="group"
          aria-label={t('ucp.analytics.windowLabel', 'Analytics time range')}
        >
          {DAY_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              data-analytics-days={option}
              aria-pressed={days === option}
              onClick={() => onDaysChange(option)}
              className={cn(
                'h-5 rounded px-1.5 text-2xs font-medium tabular-nums transition-colors',
                days === option
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {`${option}d`}
            </button>
          ))}
        </div>
      </div>

      {loading && !analytics ? (
        <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          <span>{t('ucp.analytics.loading', 'Loading access analytics…')}</span>
        </div>
      ) : error && !analytics ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground">
          <span>{error}</span>
          {onRetry ? (
            <Button type="button" size="xs" variant="outline" onClick={onRetry}>
              {t('auto.components.artifacts.ArtifactsPage.retry', 'Retry')}
            </Button>
          ) : null}
        </div>
      ) : analytics && summary ? (
        <>
          <div data-ucp-analytics-kpis="" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-md border border-border bg-muted/25 px-2.5 py-2">
              <div className="flex items-center gap-1 text-2xs text-muted-foreground">
                <Eye className="size-3" aria-hidden />
                <span>{t('ucp.analytics.kpiViews', 'Views')}</span>
              </div>
              <div
                data-kpi-views=""
                className="mt-0.5 text-sm font-semibold tabular-nums text-foreground"
              >
                {summary.total_views}
              </div>
            </div>

            <div className="rounded-md border border-border bg-muted/25 px-2.5 py-2">
              <div className="flex items-center gap-1 text-2xs text-muted-foreground">
                <Users className="size-3" aria-hidden />
                <span>{t('ucp.analytics.kpiUniqueVisitors', 'Unique visitors')}</span>
              </div>
              <div
                data-kpi-unique-visitors=""
                className="mt-0.5 text-sm font-semibold tabular-nums text-foreground"
              >
                {summary.unique_visitors}
              </div>
            </div>

            <div className="rounded-md border border-border bg-muted/25 px-2.5 py-2">
              <div className="flex items-center gap-1 text-2xs text-muted-foreground">
                <Search className="size-3" aria-hidden />
                <span>{t('ucp.analytics.kpiSearchImpressions', 'Search impressions')}</span>
              </div>
              <div
                data-kpi-search-impressions=""
                className="mt-0.5 text-sm font-semibold tabular-nums text-foreground"
              >
                {summary.search_appearances}
              </div>
            </div>

            <div className="rounded-md border border-border bg-muted/25 px-2.5 py-2">
              <div className="flex items-center gap-1 text-2xs text-muted-foreground">
                <Sparkles className="size-3" aria-hidden />
                <span>{t('ucp.analytics.kpiAgentCalls', 'Agent / tool calls')}</span>
              </div>
              <div
                data-kpi-agent-calls=""
                className="mt-0.5 text-sm font-semibold tabular-nums text-foreground"
              >
                {summary.agent_calls}
              </div>
            </div>
          </div>

          <AnalyticsTrendChart daily={analytics.daily} t={t} />

          {totalActorEvents > 0 ? (
            <div
              data-ucp-analytics-actors=""
              className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/20 px-2.5 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
                <span className="font-medium text-foreground">
                  {t('ucp.analytics.actorBreakdown', 'Human vs Bot / Agent')}
                </span>
                <div className="flex flex-wrap items-center gap-2.5 tabular-nums text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <User className="size-3" aria-hidden />
                    {t('ucp.analytics.humanCount', '{{count}} human', {
                      count: summary.human_views
                    })}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Bot className="size-3" aria-hidden />
                    {t('ucp.analytics.botCount', '{{count}} bot', {
                      count: summary.bot_views
                    })}
                  </span>
                  {summary.anonymous_views > 0 ? (
                    <span>
                      {t('ucp.analytics.anonymousCount', '{{count}} visitor', {
                        count: summary.anonymous_views
                      })}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                {summary.human_views > 0 ? (
                  <div
                    className="h-full bg-foreground/80"
                    style={{ width: `${(summary.human_views / totalActorEvents) * 100}%` }}
                  />
                ) : null}
                {summary.bot_views > 0 ? (
                  <div
                    className="h-full bg-muted-foreground/55"
                    style={{ width: `${(summary.bot_views / totalActorEvents) * 100}%` }}
                  />
                ) : null}
                {summary.anonymous_views > 0 ? (
                  <div
                    className="h-full bg-muted-foreground/25"
                    style={{ width: `${(summary.anonymous_views / totalActorEvents) * 100}%` }}
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <div className="text-2xs font-semibold text-muted-foreground">
              {t('ucp.analytics.recentActivity', 'Recent activity')}
            </div>

            {!hasAnyActivity || analytics.recent_events.length === 0 ? (
              <div
                data-ucp-analytics-empty=""
                className="rounded-md border border-border/80 bg-muted/20 px-3 py-3 text-xs text-muted-foreground"
              >
                {t(
                  'ucp.analytics.emptyState',
                  'No visits yet — share your Knotport address or custom domain to start tracking visits.'
                )}
              </div>
            ) : (
              <div
                data-ucp-analytics-recent=""
                className="divide-y divide-border rounded-md border border-border"
              >
                {analytics.recent_events.slice(0, 8).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-2xs"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Badge variant="compactMuted">{getEventKindLabel(ev.event_kind, t)}</Badge>
                      <Badge variant="compactOutline">{getActorKindLabel(ev.actor_kind, t)}</Badge>
                      {ev.referrer_domain ? (
                        <span className="inline-flex min-w-0 items-center gap-1 truncate font-mono text-muted-foreground">
                          <Globe className="size-3 shrink-0" aria-hidden />
                          <span className="truncate">{ev.referrer_domain}</span>
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatRelativeTime(ev.created_at, t)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </section>
  )
}

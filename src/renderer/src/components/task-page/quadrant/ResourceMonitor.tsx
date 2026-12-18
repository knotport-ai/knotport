import type { LeaseHealth } from '../../../../../shared/orchestration/resource-telemetry'
import { Percent, PowerIndicator, Metric } from './ResourceMetrics'
import { sourceLabel, levelLabel } from './monitor-copy'
import { governorCopy } from './governor-copy'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { DismissableLayer } from 'radix-ui/internal'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { Activity, Check, ChevronDown, ChevronUp, Play, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { isRecovering, recoverySteps, type ResourcePool, type Recovery } from './remediation'

const labels = new Map(
  Object.entries({
    github: 'GitHub',
    gitlab: 'GitLab',
    linear: 'Linear',
    knotport: 'Knotport'
  })
)

function LeaseIndicator({ health, detail = false }: { health?: LeaseHealth; detail?: boolean }) {
  const t = useTranslate()
  const style = detail
    ? 'h-12 min-w-0 overflow-hidden text-ellipsis tabular-nums leading-4'
    : 'inline-flex h-5 w-28 shrink-0 items-center gap-1.5 overflow-hidden tabular-nums'
  if (!health) {
    return <span data-lease-slot="" aria-hidden="true" className={cn(style, detail && 'block')} />
  }
  const status = {
    connecting: t('shadowLeases.connecting', 'Connecting'),
    live: t('shadowLeases.live', 'Live'),
    replaying: t('shadowLeases.replaying', 'Replaying'),
    reconnecting: t('shadowLeases.reconnecting', 'Reconnecting'),
    fenced: t('shadowLeases.fenced', 'Another controller is active')
  }[health.connection]
  const summary = t(
    'shadowLeases.summary',
    'Shadow leases · {{active}} active · {{departed}} departed · {{ambiguous}} protected · {{orphaned}} possible orphans · {{missing}} missing · {{mismatched}} mismatched · {{status}} · Cursor {{cursor}}',
    { ...health, status }
  )
  const label = health.resynced
    ? `${summary} · ${t('shadowLeases.reset', 'Snapshot restored after a replay gap')}`
    : summary
  if (detail) {
    return (
      <p data-lease-slot="" className={style} title={label}>
        {label}
      </p>
    )
  }
  const caution =
    health.connection !== 'live' ||
    health.resynced ||
    health.ambiguous + health.orphaned + health.missing + health.mismatched > 0
  return (
    <span
      data-lease-slot=""
      data-lease-health={health.connection}
      title={label}
      aria-label={label}
      className={cn(style, caution && 'text-amber-700 dark:text-amber-300')}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {t('shadowLeases.label', 'Leases')}
      <span className="w-[4ch] text-right">{health.active}</span>
    </span>
  )
}

type MonitorProps = {
  pool: ResourcePool
  state: Recovery
}

export function RecoveryOverlay({ pool, state, onClose }: MonitorProps & { onClose: () => void }) {
  const intlLocale = useIntlLocale()
  const t = useTranslate()
  const governor = pool.governor && governorCopy(t, pool.governor)
  const sample = pool.telemetry
  const steps = recoverySteps(t)
  const current = Object.keys(steps).indexOf(state.phase)
  return (
    <DismissableLayer.Root
      data-recovery-overlay=""
      role="dialog"
      aria-label={t('settings.orchestration.remediation', 'Auto-remediation')}
      className="pointer-events-auto relative mx-4 mb-4 flex max-h-[45%] shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-background text-settings-detail shadow-floating motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-150"
      onDismiss={onClose}
      onFocusOutside={(event) => event.preventDefault()}
      onPointerDownOutside={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-monitor-trigger]')) {
          event.preventDefault()
        }
      }}
    >
      <Button
        type="button"
        variant="ghost-muted"
        size="icon-sm"
        className="absolute top-2 right-2"
        aria-label={t('common.close', 'Close')}
        onClick={onClose}
      >
        <X className="size-4" />
      </Button>
      <div className="min-h-0 overflow-y-auto scrollbar-sleek">
        <div className="flex flex-wrap gap-5 px-5 py-4">
          <div className="min-w-0 flex-[2_1_480px]">
            <div className="mb-3 flex flex-wrap items-center pr-7 gap-2 font-semibold">
              {t('settings.orchestration.remediation', 'Auto-remediation')}
              <span className="font-normal text-muted-foreground">
                {pool.source
                  ? t('settings.orchestration.readOnly', 'Read only · {{source}}', {
                      source: sourceLabel(t, pool)
                    })
                  : t('settings.orchestration.previewThreads', '{{threads}} build threads', {
                      threads: pool.threads
                    })}
              </span>
            </div>
            {pool.providers.length > 0 && (
              <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                <h3 className="font-medium">
                  {t('settings.orchestration.active', 'Active workers')}
                </h3>
                <span className="tabular-nums text-muted-foreground">
                  {pool.providers
                    .map(
                      ({ name, active }) =>
                        `${labels.get(name) ?? getProviderDisplayName(name)} ${active}`
                    )
                    .join(' · ')}
                </span>
              </div>
            )}
            {pool.source ? (
              <div className="space-y-2">
                <p>
                  {t(
                    'settings.orchestration.counts',
                    '{{workers}} active workers · {{threads}} host threads',
                    { workers: pool.active ?? '—', threads: pool.threads || '—' }
                  )}
                </p>
                <LeaseIndicator health={sample?.leases} detail />
                <p
                  data-governor-slot=""
                  className="h-12 scrollbar-sleek overflow-y-auto tabular-nums leading-4"
                  aria-hidden={!governor}
                >
                  {governor?.detail}
                  <br />
                  {governor?.status}
                </p>
                {sample && (
                  <>
                    <p>
                      {t(
                        'settings.orchestration.conditions',
                        'Memory pressure · {{memory}} · Thermal · {{thermal}}',
                        {
                          memory: levelLabel(t, sample.host.memoryPressure),
                          thermal: levelLabel(t, sample.power.thermal)
                        }
                      )}
                    </p>
                    <p>
                      {sample.host.diskFreeGiB !== null &&
                        t('settings.orchestration.diskFree', '{{free}} GiB free ·', {
                          free: sample.host.diskFreeGiB.toLocaleString(intlLocale, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1
                          })
                        })}{' '}
                      {t('settings.orchestration.sampled', 'Sampled {{time}}', {
                        time: new Date(sample.sampledAtMs).toLocaleTimeString(intlLocale)
                      })}
                    </p>
                  </>
                )}
                {pool.quotas?.map((q) => (
                  <p key={q.name}>
                    {t('settings.orchestration.quota', '{{provider}} · {{used}}% quota used', {
                      provider: getProviderDisplayName(q.name),
                      used: q.usedPercent
                    })}
                  </p>
                ))}
              </div>
            ) : (
              <ol className="grid grid-cols-2 gap-x-4 gap-y-3 @min-[1080px]:grid-cols-4">
                {Object.entries(steps).map(([key, step], index) => {
                  const done = index < current || state.phase === 'recovered'
                  const live = current === index
                  return (
                    <li key={key} aria-current={live ? 'step' : undefined}>
                      <div className="mb-1 flex items-center gap-1.5 font-medium">
                        <span
                          className={cn(
                            'grid size-5 shrink-0 place-items-center rounded-full text-2xs',
                            done
                              ? 'bg-status-success/15 text-status-success'
                              : live
                                ? 'bg-slate-600 text-white motion-safe:animate-pulse'
                                : 'bg-muted text-muted-foreground'
                          )}
                        >
                          {done ? <Check className="size-3.5" /> : index + 1}
                        </span>
                        {step.name}
                      </div>
                      <p className="text-2xs leading-relaxed text-muted-foreground">
                        {step.description}
                      </p>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
          <div className="min-w-0 flex-[1_1_280px] @min-[900px]:border-l @min-[900px]:border-border @min-[900px]:pl-5">
            <h3 className="mb-2 pr-9 font-semibold">
              {t('settings.orchestration.activity', 'Ops activity')}
            </h3>
            <ol
              aria-live="polite"
              className="h-24 space-y-1.5 overflow-y-auto scrollbar-sleek text-2xs"
            >
              {state.events.length === 0 && (
                <li className="text-muted-foreground">
                  {pool.source
                    ? t(
                        'settings.orchestration.readOnlyInfo',
                        'Read-only telemetry. No recovery actions are enabled.'
                      )
                    : t(
                        'settings.orchestration.monitoring',
                        'Monitoring resources. No recovery actions yet.'
                      )}
                </li>
              )}
              {state.events.map((event) => (
                <li key={event.time} className="flex gap-2">
                  <time className="shrink-0 tabular-nums text-muted-foreground">
                    {new Date(event.time).toLocaleTimeString(intlLocale)}
                  </time>
                  {event.message}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </DismissableLayer.Root>
  )
}

export function ResourceMonitor({
  pool,
  state,
  open,
  onOpenChange,
  onSimulate
}: MonitorProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSimulate?: () => void
}) {
  const active = isRecovering(state)
  const t = useTranslate()
  const current = Object.keys(recoverySteps(t)).indexOf(state.phase)
  const title = active
    ? t('settings.orchestration.recovering', 'Recovering')
    : state.phase === 'recovered'
      ? t('settings.orchestration.recovered', 'Recovered')
      : t('settings.orchestration.healthy', 'Healthy')
  const free = pool.telemetry?.host.diskFreeGiB
  const running =
    pool.active ?? (pool.source ? '—' : pool.providers.reduce((sum, p) => sum + p.active, 0))
  const governor = pool.governor && governorCopy(t, pool.governor)
  const Chevron = open ? ChevronDown : ChevronUp
  return (
    <section
      data-resource-monitor=""
      data-resource-source={pool.telemetry?.source}
      data-sample-seq={pool.telemetry?.seq}
      aria-label={
        pool.source
          ? t('settings.orchestration.monitor', 'Resource monitor')
          : t('settings.orchestration.simulatedMonitor', 'Simulated resource monitor')
      }
      className="h-11 shrink-0 border-t border-border bg-background text-settings-detail"
    >
      <div className="flex h-full items-center gap-3 overflow-x-auto px-(--rail-page-gutter) text-muted-foreground tabular-nums whitespace-nowrap scrollbar-sleek @min-[1100px]:gap-5">
        <button
          type="button"
          data-monitor-trigger=""
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
          className="flex items-center gap-1.5 font-medium text-foreground"
        >
          <Activity
            className={cn(
              'size-4',
              active || pool.telemetry?.stale
                ? 'text-amber-700/80 dark:text-amber-300/80'
                : pool.source === 'Unavailable'
                  ? 'text-muted-foreground'
                  : 'text-foreground/55'
            )}
          />
          {pool.source ? t('settings.orchestration.resources', 'Resources') : title}
          <span className="font-normal text-muted-foreground">· {sourceLabel(t, pool)}</span>
          <Chevron className="size-3.5" />
        </button>
        <Metric
          name="CPU"
          value={pool.cpu}
          level={pool.cpu != null && pool.cpu >= 90 ? 'warning' : 'normal'}
        />
        <Metric
          name="RAM"
          value={pool.ram}
          level={pool.telemetry?.host.memoryPressure ?? 'unknown'}
        />
        <Metric
          name="Disk"
          value={pool.disk}
          level={
            free == null ? 'unknown' : free < 15 ? 'critical' : free < 25 ? 'warning' : 'normal'
          }
        />
        <PowerIndicator power={pool.power} />
        <span className="flex shrink-0 items-center gap-1">
          {t('settings.orchestration.foreground', 'Foreground')}{' '}
          <Percent name="Headroom" value={pool.headroom} />{' '}
          {t('settings.orchestration.space', 'headroom')}
        </span>
        {pool.telemetry && (
          <span className="w-28 shrink-0">
            {t('settings.orchestration.thermal', 'Thermal · {{value}}', {
              value: levelLabel(t, pool.telemetry.power.thermal)
            })}
          </span>
        )}
        <span
          className="flex shrink-0 gap-1"
          title={t(
            'settings.orchestration.runningHelp',
            'Workers currently running across all providers on this host'
          )}
        >
          <span
            data-resource-value="Workers"
            className="inline-block w-[3ch] text-right tabular-nums text-foreground"
          >
            {running}
          </span>{' '}
          {t('settings.orchestration.running', 'running')}
        </span>
        {pool.source && <LeaseIndicator health={pool.telemetry?.leases} />}
        {pool.source && (
          <span data-governor-slot="" className="inline-flex h-5 w-64 shrink-0 items-center">
            {governor && (
              <button
                type="button"
                data-monitor-trigger=""
                aria-expanded={open}
                className="truncate text-foreground"
                title={governor.reason}
                onClick={() => onOpenChange(!open)}
              >
                {governor.badge}
              </button>
            )}
          </span>
        )}
        {onSimulate && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-monitor-trigger=""
            className="ml-auto shrink-0"
            onClick={() => {
              onOpenChange(true)
              if (!active) {
                onSimulate()
              }
            }}
          >
            <Play className="size-3" />
            {active
              ? t('settings.orchestration.recovery', 'Recovery · {{step}}/4', { step: current + 1 })
              : t('settings.orchestration.simulate', 'Simulate pressure')}
          </Button>
        )}
      </div>
    </section>
  )
}

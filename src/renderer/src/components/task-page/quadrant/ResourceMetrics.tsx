import { BatteryMedium, BatteryLow, Plug } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { LeaseHealth } from '../../../../../shared/orchestration/resource-telemetry'
import type { ResourcePool } from './remediation'

const numeric = 'inline-block w-[5ch] shrink-0 text-right tabular-nums'

export function Percent({ name, value }: { name: string; value: number | null }) {
  return (
    <span data-resource-value={name} className={numeric}>
      {value == null ? '—' : `${Math.round(value)}%`}
    </span>
  )
}

type Level = 'normal' | 'warning' | 'critical' | 'unknown'

export function Metric({
  name,
  value,
  level
}: {
  name: 'CPU' | 'RAM' | 'Disk'
  value: number | null
  level: Level
}) {
  const t = useTranslate()
  return (
    <span className="flex shrink-0 items-center gap-1 text-foreground">
      <span className="text-muted-foreground">
        {name === 'Disk' ? t('settings.orchestration.disk', 'Disk') : name}
      </span>
      <span className="hidden h-[3px] w-10 overflow-hidden rounded-full bg-foreground/10 @min-[1100px]:block">
        <span
          data-level={level}
          className={cn(
            'block h-full rounded-full motion-safe:transition-[width,background-color] motion-safe:duration-300',
            level === 'critical'
              ? 'bg-rose-700/75 dark:bg-rose-300/75'
              : level === 'warning'
                ? 'bg-amber-700/75 dark:bg-amber-300/70'
                : 'bg-foreground/45'
          )}
          style={{ width: `${value ?? 0}%` }}
        />
      </span>
      <Percent name={name} value={value} />
    </span>
  )
}

export function PowerIndicator({ power }: Pick<ResourcePool, 'power'>) {
  const t = useTranslate()
  const powerLabels = new Map([
    ['paused', t('settings.orchestration.paused', 'Paused')],
    ['sleep-paused', t('settings.orchestration.sleep', 'Sleeping')],
    ['battery-low', t('settings.orchestration.low', 'Low')],
    ['eco', t('settings.orchestration.eco', 'Eco')],
    ['battery-eco', t('settings.orchestration.eco', 'Eco')]
  ])
  const battery = power.source === 'battery'
  const low =
    battery &&
    (power.mode === 'paused' ||
      power.mode === 'battery-low' ||
      (power.percent != null && power.percent <= 20))
  const Icon = !battery ? Plug : low ? BatteryLow : BatteryMedium
  const label = battery && powerLabels.get(power.mode)
  return (
    <span
      className={cn(
        'flex w-36 shrink-0 items-center gap-1',
        low
          ? 'text-rose-800/85 dark:text-rose-300/90'
          : battery &&
              (power.mode === 'eco' || power.mode === 'battery-eco') &&
              'text-amber-800/85 dark:text-amber-300/85'
      )}
    >
      {power.source === 'unknown' ? (
        t('settings.orchestration.power', 'Power —')
      ) : (
        <>
          <Icon className="size-3.5 shrink-0" />
          {battery
            ? t('settings.orchestration.battery', 'Battery')
            : t('settings.orchestration.ac', 'Plugged in')}
          {(battery || power.percent != null) && (
            <Percent name="Power" value={power.percent ?? null} />
          )}
          {label && <span>· {label}</span>}
        </>
      )}
    </span>
  )
}

export function LeaseIndicator({
  health,
  detail = false
}: {
  health?: LeaseHealth
  detail?: boolean
}) {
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

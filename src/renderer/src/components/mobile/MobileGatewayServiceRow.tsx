import { ChevronRight, Cloud } from 'lucide-react'
import type { ReactNode } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '../ui/button'
import {
  gatewayHealthLabel,
  gatewayHealthTone,
  gatewayServiceName
} from './gateway-service-health-copy'
import { formatDataSize } from './gateway-service-format'
import { useGatewayServiceHealth, type GatewayServiceHealth } from './use-gateway-service-health'

const TONE_CLASS = {
  success: 'bg-status-dot-success',
  warning: 'bg-status-dot-warning',
  neutral: 'bg-status-dot-neutral'
} as const

/** A dot and a word for how a gateway is doing. */
export function GatewayStateIndicator({
  tone,
  label
}: {
  tone: keyof typeof TONE_CLASS
  label: string
}): React.JSX.Element {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden="true" className={cn('size-1.5 rounded-full', TONE_CLASS[tone])} />
      {label}
    </span>
  )
}

export function GatewayServiceIndicator({
  health
}: {
  health: GatewayServiceHealth
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <GatewayStateIndicator tone={gatewayHealthTone(health)} label={gatewayHealthLabel(health, t)} />
  )
}

/** The gateway service in the list: its plan behind the name, Turn off beside it. Nothing when off. */
export function GatewayServiceRow({
  disabled,
  onOpen,
  onTurnOff
}: {
  disabled: boolean
  onOpen: () => void
  onTurnOff: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const health = useGatewayServiceHealth()
  const { service, account, kind } = health
  if (service.host === null) {
    return null
  }
  const name = gatewayServiceName(service.official, t)
  const loaded = account.result?.ok ? account.result.account : null
  // A service that has not opened has no plan to look at.
  const opens = kind !== 'not-available'
  const detail = !opens
    ? t(
        'components.mobile.gateways.service.rowNotAvailable',
        'Not available yet — phones on the same network still work.'
      )
    : !service.official
      ? service.host
      : loaded
        ? t(
            'components.mobile.gateways.service.rowPlan',
            '{{plan}} plan · {{used}} of {{total}} this month',
            {
              plan: loaded.plan.name,
              used: formatDataSize(loaded.monthUsedBytes, locale),
              total: formatDataSize(loaded.plan.monthlyBytes, locale)
            }
          )
        : t('components.mobile.gateways.service.rowDetail', 'Plan and usage')
  const summary = (
    <>
      <Cloud
        className={cn('size-5 shrink-0', !opens && 'text-muted-foreground')}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium">{name}</span>
          <GatewayServiceIndicator health={health} />
        </span>
        <span className={cn('mt-0.5 block text-xs text-muted-foreground', opens && 'truncate')}>
          {detail}
        </span>
      </span>
    </>
  )
  const summaryClass = 'flex min-w-0 flex-1 items-center gap-3 rounded-md text-left'
  return (
    <div className="flex min-w-0 items-center gap-1 py-2.5" data-testid="gateway-service-row">
      {opens ? (
        <button
          type="button"
          className={cn(
            summaryClass,
            'cursor-pointer focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default'
          )}
          disabled={disabled}
          onClick={onOpen}
        >
          {summary}
        </button>
      ) : (
        <div className={summaryClass}>{summary}</div>
      )}
      <Button
        type="button"
        variant="ghost-muted"
        size="toolbar"
        disabled={disabled}
        onClick={onTurnOff}
      >
        {t('components.mobile.gateways.service.turnOff', 'Turn off')}
      </Button>
      {opens ? (
        // The name beside it opens the same page for the keyboard and screen readers.
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm"
          tabIndex={-1}
          aria-hidden="true"
          disabled={disabled}
          onClick={onOpen}
        >
          <ChevronRight className="size-4" />
        </Button>
      ) : null}
    </div>
  )
}

/** One way to add a gateway, as a row to choose. */
export function GatewayMethodButton({
  label,
  note,
  detail,
  icon,
  onChoose
}: {
  label: string
  /** A quiet word after the label. */
  note?: string
  detail: ReactNode
  icon: ReactNode
  onChoose: () => void
}): React.JSX.Element {
  return (
    <li>
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-3 px-1 py-2.5 text-left transition-colors hover:bg-modal-tonal-surface-hover active:bg-modal-tonal-surface-active focus-visible:outline-2 focus-visible:outline-ring"
        onClick={onChoose}
      >
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">
            {label}
            {note ? (
              <span className="ml-2 text-xs font-normal text-muted-foreground">· {note}</span>
            ) : null}
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
            {detail}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  )
}

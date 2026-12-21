import { ChevronRight, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { gatewayServiceStateLabel, type GatewayService } from './use-gateway-service'

/** A dot and a word for how this computer stands with the gateway service. */
export function GatewayServiceIndicator({
  service
}: {
  service: GatewayService
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className={cn(
          'size-1.5 rounded-full bg-status-dot-neutral',
          (service.state === 'connected' || service.state === 'ready') && 'bg-status-dot-success',
          (service.state === 'connecting' || service.state === 'sign-in') && 'bg-status-dot-warning'
        )}
      />
      {gatewayServiceStateLabel(service.state, t)}
    </span>
  )
}

/** The gateway service among the person's gateways; opens its plan and usage. Nothing when it is off. */
export function GatewayServiceRow({
  service,
  label,
  disabled,
  onOpen
}: {
  service: GatewayService
  label: string
  disabled: boolean
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (service.host === null) {
    return null
  }
  return (
    <button
      type="button"
      className="flex w-full min-w-0 items-center gap-3 rounded-lg bg-settings-control px-3 py-2.5 text-left transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
      disabled={disabled}
      onClick={onOpen}
      data-testid="gateway-service-row"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Sparkles className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium">{label}</span>
          <GatewayServiceIndicator service={service} />
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {service.official
            ? t('components.mobile.gateways.service.rowDetail', 'Plan, usage and upgrades')
            : service.host}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  )
}

/** One way to add a gateway, as a row to choose. */
export function GatewayMethodButton({
  label,
  detail,
  icon,
  onChoose
}: {
  label: string
  detail: string
  icon: ReactNode
  onChoose: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
      onClick={onChoose}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{detail}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  )
}

import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { gatewayReach } from '../../../../shared/gateway/cloud-gateway-install'
import { Button } from '../ui/button'
import { Dialog, DialogTrigger } from '../ui/dialog'
import { hasAnyGateway } from './gateway-entry'
import { gatewayServiceName } from './gateway-service-health-copy'
import type { MobileGatewayStatus } from './mobile-gateway-status'
import { MobileGatewayDialogContent } from './MobileGatewayDialogContent'
import { GatewayServiceIndicator, GatewayStateIndicator } from './MobileGatewayServiceRow'
import { useGatewayServiceHealth } from './use-gateway-service-health'

/** The Gateways dialog and, unless the caller brings its own, the settings row that opens it. */
export function MobileCloudGatewayManager({
  status,
  busy,
  onBusyChange,
  onStatus,
  trigger,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange
}: {
  status: MobileGatewayStatus
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onStatus: (status: MobileGatewayStatus, routeChanged: boolean) => void
  /** A compact surface (the Phone popover footer) supplies its own quiet trigger; null for none. */
  trigger?: React.ReactElement | null
  /** Optional controlled open state for callers opening this dialog from a menu item. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = (next: boolean): void => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next)
    }
    controlledOnOpenChange?.(next)
  }
  // Counts openings, so each one starts fresh while a closing dialog keeps its page to the end.
  const [opening, setOpening] = useState({ open, count: 0 })
  if (opening.open !== open) {
    setOpening({ open, count: opening.count + (open ? 1 : 0) })
  }

  const health = useGatewayServiceHealth()
  const { service } = health
  const current = status.link
  const dialing = current !== null || (status.publicAccess && status.publicUrl !== null)
  const indicator = (
    <GatewayStateIndicator
      tone={current?.connected ? 'success' : dialing ? 'warning' : 'neutral'}
      label={
        current?.connected
          ? t('components.mobile.gateways.design.connected', 'Connected')
          : dialing
            ? t('components.mobile.gateways.connecting', 'Connecting…')
            : t('components.mobile.gateways.design.noGateway', 'No gateway in use')
      }
    />
  )
  const reach = current ? gatewayReach(current.url) : null
  const reachHint =
    reach === 'tailscale'
      ? t('components.mobile.gateways.design.tailscale', 'Requires the same Tailscale network')
      : reach === 'private'
        ? t('components.mobile.gateways.design.private', 'Requires the same private network')
        : null
  const serviceName = gatewayServiceName(service.official, t)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next)
        }
      }}
    >
      {trigger === null ? null : trigger ? (
        <DialogTrigger asChild>{trigger}</DialogTrigger>
      ) : (
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-32">
            <p className="text-sm font-medium">
              {t('components.mobile.gateways.management.title', 'Gateways')}
            </p>
            {service.host !== null ? (
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="max-w-full truncate text-xs text-foreground/80">
                  {service.official ? serviceName : `${serviceName} · ${service.host}`}
                </span>
                <GatewayServiceIndicator health={health} />
              </div>
            ) : null}
            {dialing || service.host === null ? (
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                {current ? (
                  <span
                    className="max-w-full truncate text-xs text-foreground/80"
                    title={current.relayLabel}
                  >
                    {current.relayLabel}
                  </span>
                ) : null}
                {indicator}
              </div>
            ) : null}
            {reachHint ? <p className="mt-1 text-xs text-muted-foreground">{reachHint}</p> : null}
          </div>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={busy}>
              {hasAnyGateway(status, service)
                ? t('components.mobile.gateways.design.manage', 'Manage gateways')
                : t('components.mobile.gateways.management.addTitle', 'Add a gateway')}
            </Button>
          </DialogTrigger>
        </div>
      )}
      <MobileGatewayDialogContent
        key={opening.count}
        status={status}
        busy={busy}
        onBusyChange={onBusyChange}
        onStatus={onStatus}
        onClose={() => setOpen(false)}
        indicator={indicator}
      />
    </Dialog>
  )
}

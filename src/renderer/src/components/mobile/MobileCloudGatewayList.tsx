import { Check, Link2, LoaderCircle, MoreHorizontal, Server, Trash2, Unplug } from 'lucide-react'
import type { ReactNode } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../ui/dropdown-menu'
import { gatewayAddressFailure, gatewaySettleFailure } from './cloud-gateway-copy'
import { gatewayDisplayAddress } from './gateway-entry'
import type { MobileGatewayStatus, RunGatewayAction } from './mobile-gateway-status'

function GatewayRow({
  icon: Icon,
  name,
  detail,
  indicator,
  working,
  busy,
  onUse,
  menu,
  onRemove
}: {
  icon: typeof Server
  name: string
  detail: string
  /** The connection of the gateway in use; absent on every other row. */
  indicator?: ReactNode
  working: boolean
  busy: boolean
  onUse?: () => void
  /** What the row can do besides Use and Remove. */
  menu?: ReactNode
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const active = indicator !== undefined
  return (
    <li
      className="flex min-w-0 items-center gap-3 py-2.5"
      aria-current={active ? 'true' : undefined}
    >
      <Icon
        className={cn('size-5 shrink-0', !active && 'text-muted-foreground')}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="max-w-full truncate text-sm font-medium" title={name}>
            {name}
          </span>
          {active ? (
            <>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-status-success">
                <Check className="size-3.5" aria-hidden="true" />
                {t('components.mobile.gateways.design.inUse', 'In use')}
              </span>
              <span className="text-xs text-muted-foreground" aria-hidden="true">
                ·
              </span>
              {indicator}
            </>
          ) : null}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground" title={detail}>
          {detail}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {onUse ? (
          <Button
            type="button"
            variant="ghost"
            size="toolbar"
            disabled={busy}
            onClick={onUse}
            aria-label={
              working
                ? undefined
                : t('components.mobile.gateways.design.useNamed', 'Use {{name}}', { name })
            }
          >
            {working ? (
              <>
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                {t('components.mobile.gateways.connecting', 'Connecting…')}
              </>
            ) : (
              t('components.mobile.gateways.design.use', 'Use')
            )}
          </Button>
        ) : null}
        {menu ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-sm"
                disabled={busy}
                aria-label={t('components.mobile.gateways.design.options', 'Options for {{name}}', {
                  name
                })}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          type="button"
          variant="ghost-muted-destructive"
          size="icon-sm"
          disabled={busy}
          onClick={onRemove}
          aria-label={t('components.mobile.gateways.design.removeNamed', 'Remove {{name}}', {
            name
          })}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
    </li>
  )
}

/** The person's own gateways, of which this computer uses one at a time. Nothing when there are none. */
export function MobileCloudGatewayList({
  status,
  busy,
  workingGateway,
  indicator,
  run,
  onRemove,
  onRemoveAddress,
  onEditAddress
}: {
  status: MobileGatewayStatus
  busy: boolean
  workingGateway: string | null
  indicator: ReactNode
  run: RunGatewayAction
  onRemove: (id: string, name: string) => void
  onRemoveAddress: (address: string, active: boolean) => void
  onEditAddress: (url: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const current = status.link
  const managed = current && !current.open ? current : null
  const saved = status.former.toSorted((a, b) => a.label.localeCompare(b.label, locale))
  const address = status.publicUrl ?? (current?.open ? current.url : null)
  if (!managed && saved.length === 0 && address === null) {
    return null
  }
  const addressInUse = address !== null && !managed && (status.publicAccess || current !== null)
  const settleFailure = gatewaySettleFailure(t)
  const disconnectionNote = t(
    'components.mobile.gateways.design.disconnected',
    'Disconnected. The gateway is saved for later.'
  )
  const switchedNote = (name: string): string =>
    managed
      ? t(
          'components.mobile.gateways.design.switched',
          'Now using {{name}}. The previous gateway keeps serving paired phones for up to 24 hours.',
          { name }
        )
      : t('components.mobile.gateways.design.nowUsing', 'Now using {{name}}.', { name })
  const disconnect = (request: Parameters<RunGatewayAction>[0]): React.JSX.Element => (
    <DropdownMenuItem
      onSelect={() => void run(request, settleFailure, { message: disconnectionNote })}
    >
      <Unplug className="size-4" />
      {t('components.mobile.gateways.management.disconnect', 'Disconnect')}
    </DropdownMenuItem>
  )

  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 pb-1.5 text-xs text-muted-foreground">
        <h3 className="font-medium">
          {t('components.mobile.gateways.design.yourGateways', 'Your gateways')}
        </h3>
        <span>{t('components.mobile.gateways.design.oneAtATime', 'One in use at a time')}</span>
      </div>
      <ul className="divide-y divide-modal-tonal-hairline shadow-[inset_0_1px_0_var(--modal-tonal-hairline),inset_0_-1px_0_var(--modal-tonal-hairline)]">
        {managed ? (
          <GatewayRow
            icon={Server}
            name={managed.relayLabel}
            detail={gatewayDisplayAddress(managed.url)}
            indicator={indicator}
            working={false}
            busy={busy}
            menu={disconnect({
              action: 'settle',
              gatewayId: managed.relayGatewayId,
              choice: 'keep'
            })}
            onRemove={() => onRemove(managed.relayGatewayId, managed.relayLabel)}
          />
        ) : null}
        {saved.map(({ gatewayId, label, url, state, otherComputers, otherPhones }) => (
          <GatewayRow
            key={gatewayId}
            icon={Server}
            name={label}
            detail={
              state === 'asking'
                ? t(
                    'components.mobile.gateways.design.unused',
                    'No other device is using this gateway.'
                  )
                : (otherComputers ?? 0) + (otherPhones ?? 0) > 0
                  ? t('components.mobile.gateways.design.shared', 'Still in use by other devices')
                  : gatewayDisplayAddress(url)
            }
            working={workingGateway === gatewayId}
            busy={busy}
            onUse={() =>
              void run(
                { action: 'use', gatewayId },
                t(
                  'components.mobile.gateways.design.switchFailed',
                  'Couldn’t connect to {{name}}. Check that the gateway is reachable and try again.',
                  { name: label }
                ),
                { row: gatewayId, message: switchedNote(label) }
              )
            }
            menu={
              state === 'asking' ? (
                <DropdownMenuItem
                  onSelect={() =>
                    void run({ action: 'settle', gatewayId, choice: 'keep' }, settleFailure, {
                      routeChanged: false
                    })
                  }
                >
                  {t('components.mobile.gateways.management.keepSaved', 'Keep saved')}
                </DropdownMenuItem>
              ) : undefined
            }
            onRemove={() => onRemove(gatewayId, label)}
          />
        ))}
        {address !== null ? (
          <GatewayRow
            icon={Link2}
            name={gatewayDisplayAddress(address)}
            detail={
              addressInUse
                ? t('components.mobile.gateways.design.addressRoute', 'Connected by address')
                : t('components.mobile.gateways.design.addressMethod', 'Connect by address')
            }
            indicator={addressInUse ? indicator : undefined}
            working={workingGateway === 'address'}
            busy={busy}
            onUse={
              addressInUse
                ? undefined
                : () =>
                    void run(
                      managed
                        ? { action: 'public', enabled: true, replace: true }
                        : { action: 'public', enabled: true },
                      gatewayAddressFailure(t),
                      { row: 'address', message: switchedNote(gatewayDisplayAddress(address)) }
                    )
            }
            menu={
              <>
                <DropdownMenuItem onSelect={() => onEditAddress(address)}>
                  {t('components.mobile.gateways.management.editAddress', 'Edit address')}
                </DropdownMenuItem>
                {addressInUse ? disconnect({ action: 'public', enabled: false }) : null}
              </>
            }
            onRemove={() => onRemoveAddress(address, addressInUse)}
          />
        ) : null}
      </ul>
    </section>
  )
}

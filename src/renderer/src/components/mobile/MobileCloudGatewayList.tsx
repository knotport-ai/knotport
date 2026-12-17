import { Cloud, LoaderCircle, MoreHorizontal, Trash2, Unplug } from 'lucide-react'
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
import type { MobileGatewayStatus, RunGatewayAction } from './MobileCloudGatewayManager'

const displayAddress = (url: string): string => url.replace(/^wss:\/\//, '')

function GatewayRow({
  name,
  detail,
  active,
  leading,
  children
}: {
  name: string
  detail: string
  active?: boolean
  leading?: ReactNode
  children?: ReactNode
}): React.JSX.Element {
  return (
    <li className="flex min-w-0 items-center gap-3 px-3 py-2.5">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground',
          active && 'bg-primary/10 text-primary'
        )}
      >
        <Cloud className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="max-w-full truncate text-sm font-medium" title={name}>
            {name}
          </span>
          {leading}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground" title={detail}>
          {detail}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </li>
  )
}

export function MobileCloudGatewayList({
  status,
  busy,
  workingGateway,
  indicator,
  run,
  onRemove,
  onEditAddress
}: {
  status: MobileGatewayStatus
  busy: boolean
  workingGateway: string | null
  indicator: ReactNode
  run: RunGatewayAction
  onRemove: (id: string, name: string) => void
  onEditAddress: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const current = status.link
  const managed = current && !current.open ? current : null
  const saved = status.former.toSorted((a, b) => a.label.localeCompare(b.label, locale))
  const hasAddress = status.publicUrl !== null
  const dialingAddress = status.publicAccess && hasAddress && !current
  const disconnect = t('components.mobile.gateways.management.disconnect', 'Disconnect')
  const remove = t('components.mobile.gateways.former.remove', 'Remove')
  const settleFailure = t(
    'components.mobile.gateways.former.settleFailed',
    'Could not update that gateway. Try again.'
  )
  const connecting = t('components.mobile.gateways.connecting', 'Connecting…')
  const editAddress = t('components.mobile.gateways.management.editAddress', 'Edit address')
  const addressMethod = t('components.mobile.gateways.design.addressMethod', 'Connect by address')
  const disconnectionNote = t(
    'components.mobile.gateways.design.disconnected',
    'Disconnected. The gateway is saved for later.'
  )
  const addressFailed = t(
    'components.mobile.gateways.design.addressFailed',
    'Couldn’t connect. Check the address and that the gateway accepts connections without a link code.'
  )

  const rowMenu = (name: string, items: ReactNode): React.JSX.Element => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={busy}
          aria-label={t('components.mobile.gateways.design.options', 'Options for {{name}}', {
            name
          })}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{items}</DropdownMenuContent>
    </DropdownMenu>
  )
  const useButton = (id: string, name: string, action: () => void): React.JSX.Element => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={action}
      aria-label={t('components.mobile.gateways.design.useNamed', 'Use {{name}}', { name })}
    >
      {workingGateway === id ? (
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
      ) : null}
      {workingGateway === id ? connecting : t('components.mobile.gateways.design.use', 'Use')}
    </Button>
  )

  return (
    <>
      {current || saved.length || hasAddress ? (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {current ? (
            <GatewayRow
              name={current.relayLabel}
              detail={displayAddress(current.url)}
              active
              leading={indicator}
            >
              {rowMenu(
                current.relayLabel,
                managed ? (
                  <>
                    <DropdownMenuItem
                      onSelect={() =>
                        void run(
                          {
                            action: 'settle',
                            gatewayId: managed.relayGatewayId,
                            choice: 'keep'
                          },
                          settleFailure,
                          { message: disconnectionNote }
                        )
                      }
                    >
                      <Unplug className="size-4" />
                      {disconnect}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => onRemove(managed.relayGatewayId, managed.relayLabel)}
                    >
                      <Trash2 className="size-4" />
                      {remove}
                    </DropdownMenuItem>
                  </>
                ) : (
                  <>
                    <DropdownMenuItem onSelect={() => onEditAddress(current.url)}>
                      {editAddress}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        void run({ action: 'public', enabled: false }, settleFailure, {
                          message: disconnectionNote
                        })
                      }
                    >
                      <Unplug className="size-4" />
                      {disconnect}
                    </DropdownMenuItem>
                  </>
                )
              )}
            </GatewayRow>
          ) : null}
          {saved.map(({ gatewayId, label, url, state, otherComputers, otherPhones }) => (
            <GatewayRow
              key={gatewayId}
              name={label}
              detail={
                state === 'asking'
                  ? t(
                      'components.mobile.gateways.design.unused',
                      'No other device is using this gateway.'
                    )
                  : (otherComputers ?? 0) + (otherPhones ?? 0) > 0
                    ? t('components.mobile.gateways.design.shared', 'Still in use by other devices')
                    : displayAddress(url)
              }
            >
              {useButton(
                gatewayId,
                label,
                () =>
                  void run(
                    { action: 'use', gatewayId },
                    t(
                      'components.mobile.gateways.design.switchFailed',
                      'Couldn’t connect to {{name}}. Check that the gateway is reachable and try again.',
                      { name: label }
                    ),
                    { row: gatewayId }
                  )
              )}
              {rowMenu(
                label,
                <>
                  {state === 'asking' ? (
                    <DropdownMenuItem
                      onSelect={() =>
                        void run({ action: 'settle', gatewayId, choice: 'keep' }, settleFailure, {
                          routeChanged: false
                        })
                      }
                    >
                      {t('components.mobile.gateways.management.keepSaved', 'Keep saved')}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => onRemove(gatewayId, label)}
                  >
                    <Trash2 className="size-4" />
                    {remove}
                  </DropdownMenuItem>
                </>
              )}
            </GatewayRow>
          ))}
          {status.publicUrl && !current?.open && !managed ? (
            <GatewayRow
              name={t('components.mobile.gateways.design.addressRoute', 'Address connection')}
              detail={displayAddress(status.publicUrl)}
              leading={dialingAddress ? indicator : undefined}
            >
              {!dialingAddress
                ? useButton(
                    'address',
                    addressMethod,
                    () =>
                      void run({ action: 'public', enabled: true }, addressFailed, {
                        row: 'address'
                      })
                  )
                : null}
              {rowMenu(
                addressMethod,
                <>
                  <DropdownMenuItem onSelect={() => onEditAddress(status.publicUrl ?? '')}>
                    {editAddress}
                  </DropdownMenuItem>
                  {dialingAddress ? (
                    <DropdownMenuItem
                      onSelect={() => void run({ action: 'public', enabled: false }, settleFailure)}
                    >
                      {disconnect}
                    </DropdownMenuItem>
                  ) : null}
                </>
              )}
            </GatewayRow>
          ) : null}
        </ul>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
          {t(
            'components.mobile.gateways.design.empty',
            'Add a gateway for access from another network.'
          )}
        </div>
      )}
    </>
  )
}

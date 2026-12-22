import { Check, ChevronDown, Plus, SlidersHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  PhoneLiveTransport,
  PhoneRoutePolicy
} from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import type { ManagedRoute } from '../use-managed-route'

export function routePolicyShortLabel(
  policy: PhoneRoutePolicy,
  hasOwnGateway: boolean,
  t: Translate
): string {
  switch (policy) {
    case 'auto':
      return hasOwnGateway
        ? t('components.mobile.route.policy.autoShort', 'Anywhere')
        : t('components.mobile.route.policy.anywhere', 'Anywhere')
    case 'own-gateway':
      return t('components.mobile.route.policy.ownGateway', 'Own gateway')
    case 'knotport-cloud':
      return t('components.mobile.route.policy.knotportCloud', 'Knotport Gateway')
    case 'same-network':
      return t('components.mobile.route.policy.sameNetworkShort', 'Same network')
  }
}

export function PhoneLiveTransportPill({
  transport
}: {
  transport: PhoneLiveTransport
}): React.JSX.Element {
  const t = useTranslate()
  const label =
    transport === 'lan'
      ? t('components.mobile.route.transport.lan', 'LAN')
      : transport === 'tailscale'
        ? t('components.mobile.route.transport.tailscale', 'Tailscale')
        : transport === 'own-gateway'
          ? t('components.mobile.route.transport.ownGateway', 'Own gateway')
          : t('components.mobile.route.transport.knotportCloud', 'Knotport Gateway')
  const toneClass =
    transport === 'lan' || transport === 'tailscale'
      ? 'bg-status-wash text-status-success'
      : transport === 'own-gateway'
        ? 'bg-status-wash text-badge-info'
        : 'bg-status-wash text-status-warning-text'

  return (
    <span
      className={cn(
        'inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none',
        toneClass
      )}
      data-phone-live-transport={transport}
    >
      {label}
    </span>
  )
}

/**
 * Progressive-disclosure route menu: only the routes this computer can offer. Without an own gateway
 * that is "Anywhere" and "Same network only", and just the latter until Knotport Gateway is open.
 */
export function PhoneRoutePolicyMenu({
  value,
  onChange,
  hasOwnGateway,
  ownGatewayHost,
  managedRoute,
  relayBlocked = false,
  disabled = false,
  ariaLabel,
  hasGateways = false,
  onManageGateways
}: {
  value: PhoneRoutePolicy
  onChange: (next: PhoneRoutePolicy) => void
  hasOwnGateway: boolean
  ownGatewayHost?: string | null
  managedRoute: ManagedRoute
  relayBlocked?: boolean
  disabled?: boolean
  ariaLabel?: string
  /** The list of gateways has something in it to manage. */
  hasGateways?: boolean
  onManageGateways?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const gatewayLabel =
    ownGatewayHost ?? t('components.mobile.route.policy.ownGatewayFallback', 'your own gateway')
  const hasManaged = managedRoute !== 'none'
  type RouteOption = {
    policy: PhoneRoutePolicy
    title: string
    description: string
    disabled?: boolean
  }
  const routes: (RouteOption & { offered: boolean })[] = hasOwnGateway
    ? [
        {
          policy: 'auto',
          offered: true,
          title: t('components.mobile.route.policy.anywhereAuto', 'Anywhere (Auto)'),
          description: hasManaged
            ? t(
                'components.mobile.route.policy.anywhereAutoDesc',
                'Wi-Fi, then your gateway or Knotport Gateway'
              )
            : t('components.mobile.route.autoOwnOnly', 'Wi-Fi, then {{gateway}}', {
                gateway: gatewayLabel
              })
        },
        {
          policy: 'own-gateway',
          offered: true,
          title: t('components.mobile.route.policy.ownGateway', 'Own gateway'),
          description: t(
            'components.mobile.route.policy.ownGatewayDesc',
            'Wi-Fi, then {{host}} only',
            { host: gatewayLabel }
          )
        },
        {
          policy: 'knotport-cloud',
          offered: hasManaged,
          title: t('components.mobile.route.policy.knotportCloud', 'Knotport Gateway'),
          description: relayBlocked
            ? t('components.mobile.route.serviceBlocked', 'Your team turned the gateway off.')
            : t(
                'components.mobile.route.policy.knotportCloudDesc',
                'Wi-Fi, then Knotport Gateway only'
              ),
          disabled: relayBlocked
        },
        {
          policy: 'same-network',
          offered: true,
          title: t('components.mobile.route.policy.sameNetworkOnly', 'Same network only'),
          description: t(
            'components.mobile.route.policy.sameNetworkOnlyStrictDesc',
            'Wi-Fi only · turns off all remote routes'
          )
        }
      ]
    : [
        {
          policy: 'auto',
          offered: hasManaged,
          title: t('components.mobile.route.policy.anywhere', 'Anywhere'),
          description: relayBlocked
            ? t('components.mobile.route.serviceBlocked', 'Your team turned the gateway off.')
            : t(
                'components.mobile.route.policy.anywhereDesc',
                'Wi-Fi at home, Knotport Gateway away'
              ),
          disabled: relayBlocked
        },
        {
          policy: 'same-network',
          offered: true,
          title: t('components.mobile.route.policy.sameNetworkOnly', 'Same network only'),
          description: t(
            'components.mobile.route.policy.sameNetworkOnlyDesc',
            'Wi-Fi or Tailscale only · no gateways'
          )
        }
      ]

  const options = routes.filter((route) => route.offered)
  const offers = (policy: PhoneRoutePolicy): boolean =>
    options.some((option) => option.policy === policy)
  // A saved route that is not on offer stays saved; the menu marks the one it amounts to now.
  const displayValue = offers(value) ? value : offers('auto') ? 'auto' : 'same-network'
  const triggerLabel = routePolicyShortLabel(displayValue, hasOwnGateway, t)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={
            ariaLabel ??
            t('components.mobile.route.policy.pickerAria', 'Connection route: {{route}}', {
              route: triggerLabel
            })
          }
          data-phone-route-trigger=""
          className={cn(
            'inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1 rounded-[7px] bg-modal-tonal-surface-hover px-2 text-xs font-medium text-popover-foreground transition-colors outline-none',
            'hover:bg-modal-tonal-surface-active focus-visible:ring-[2px] focus-visible:ring-ring/60',
            'disabled:cursor-not-allowed disabled:opacity-50'
          )}
        >
          <span className="truncate">{triggerLabel}</span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        surface="tonal"
        className="w-[272px]"
        data-phone-route-menu=""
      >
        {options.map((option) => {
          const selected = displayValue === option.policy
          return (
            <DropdownMenuItem
              key={option.policy}
              disabled={option.disabled}
              onSelect={() => {
                if (!option.disabled && option.policy !== value) {
                  onChange(option.policy)
                }
              }}
              data-phone-route-option={option.policy}
              className="items-start"
            >
              <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center text-badge-info">
                {selected ? <Check className="size-3.5" aria-hidden /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] leading-4 font-medium text-popover-foreground">
                  {option.title}
                </span>
                <span className="mt-0.5 block text-[11px] leading-[14.5px] text-muted-foreground">
                  {option.description}
                </span>
              </span>
            </DropdownMenuItem>
          )
        })}
        {onManageGateways ? (
          <>
            <DropdownMenuSeparator className="my-1" />
            <DropdownMenuItem
              onSelect={() => onManageGateways()}
              data-phone-route-manage-gateways=""
            >
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {hasGateways ? (
                  <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden />
                ) : (
                  <Plus className="size-3.5 shrink-0" aria-hidden />
                )}
                <span>
                  {hasGateways
                    ? t('components.mobile.gateways.design.manageEllipsis', 'Manage gateways…')
                    : t('components.mobile.gateways.management.addEllipsis', 'Add a gateway…')}
                </span>
              </span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

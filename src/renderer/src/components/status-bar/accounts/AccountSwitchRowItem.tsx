import { Check } from 'lucide-react'
import React from 'react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function AccountSwitchRowItem({
  label,
  detail,
  active,
  children,
  action,
  className,
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuItem>, 'children'> & {
  label: string
  /** Secondary line, e.g. workspace or the ID that tells same-email accounts apart. */
  detail?: string | null
  active: boolean
  /** Usage shown in the fixed-width right column so rows line up. */
  children?: React.ReactNode
  /** Rendered beside the item, not inside it, so its own menu item stays separately focusable. */
  action?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const actionEnabled =
    React.isValidElement<{ disabled?: boolean }>(action) && action.props.disabled !== true
  return (
    // Why the wrapper owns the fill: the row and its action are two menu items that must hover as one.
    <div
      data-current={active ? 'true' : undefined}
      data-pressable={!props.disabled || actionEnabled ? '' : undefined}
      className="flex shrink-0 items-center rounded-lg data-[current=true]:bg-accent not-data-[current=true]:data-pressable:hover:bg-black/8 not-data-[current=true]:has-[[data-highlighted]]:bg-black/8 dark:not-data-[current=true]:data-pressable:hover:bg-white/14 dark:not-data-[current=true]:has-[[data-highlighted]]:bg-white/14"
    >
      <DropdownMenuItem
        title={detail ? `${label}\n${detail}` : label}
        {...props}
        aria-current={active ? 'true' : undefined}
        data-current={active ? 'true' : undefined}
        variant="account-row"
        className={cn(
          'min-w-0 flex-1 group-data-[compact=true]/usage-accounts:min-h-8!',
          detail && 'group-data-[compact=true]/usage-accounts:min-h-[52px]!',
          className
        )}
      >
        <span className="flex w-4 shrink-0 justify-center group-data-[compact=true]/usage-accounts:order-last">
          {active ? (
            <>
              <Check className="size-3.5" />
              <span className="sr-only">
                {t('auto.components.status.bar.StatusBar.ff0fbe9311', 'Active')}
              </span>
            </>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col group-data-[compact=true]/usage-accounts:gap-0.5">
          <span className="truncate">{label}</span>
          {detail ? (
            <span className="truncate text-[11.5px] text-muted-foreground">{detail}</span>
          ) : null}
        </span>
        {children ? <div className="w-1/2 max-w-48 shrink-0 text-xs">{children}</div> : null}
      </DropdownMenuItem>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

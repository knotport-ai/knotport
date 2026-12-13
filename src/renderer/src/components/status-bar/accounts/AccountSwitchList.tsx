import { UserPlus } from 'lucide-react'
import React from 'react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '../../../store/index'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'

export const CompactUsageAccountsContext = React.createContext(false)

export function AccountSwitchList({
  heading,
  compact = false,
  children
}: {
  heading: string
  compact?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const display = normalizeUsagePercentageDisplay(
    useAppStore((state) => state.usagePercentageDisplay)
  )
  return (
    <div
      className={compact ? 'group/usage-accounts px-2 pb-1' : 'pb-1'}
      data-compact={compact || undefined}
    >
      <DropdownMenuLabel>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{heading}</span>
          <span className="flex shrink-0 items-end gap-1 text-right">
            <span className="min-w-9 whitespace-nowrap">
              {display === 'used'
                ? t('auto.components.status.bar.AccountSwitchList.used', 'Used')
                : t('auto.components.status.bar.AccountSwitchList.left', 'Left')}
            </span>
          </span>
        </span>
      </DropdownMenuLabel>
      <div
        className={
          compact
            ? 'max-h-[min(240px,40vh)] overflow-x-hidden overflow-y-auto scrollbar-sleek'
            : 'max-h-[min(300px,40vh)] overflow-y-auto scrollbar-sleek'
        }
      >
        {children}
      </div>
    </div>
  )
}

/** Groups accounts that need a sign-in below the usable ones. */
export function AccountSwitchSignedOutHeading(): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenuLabel className="mt-1">
      {t('auto.components.status.bar.StatusBar.signedOutAccounts', 'Signed out')}
    </DropdownMenuLabel>
  )
}

/**
 * Account list plus a settings link. When the only row is the active account the panel already
 * names, the list is a duplicate, so it becomes a prompt to add another instead.
 */
export function AccountSwitchSection({
  heading,
  targets,
  panelShowsActiveAccount,
  compact: compactProp,
  onOpenSettings,
  children
}: {
  heading: string
  targets: readonly { active: boolean }[]
  panelShowsActiveAccount: boolean
  compact?: boolean
  onOpenSettings: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const compactContext = React.useContext(CompactUsageAccountsContext)
  const compact = compactProp ?? compactContext
  if (panelShowsActiveAccount && targets.length === 1 && targets[0].active) {
    const label = t(
      'auto.components.status.bar.StatusBar.addAnotherAccount',
      'Add another account…'
    )
    return (
      <>
        {compact ? null : <DropdownMenuSeparator />}
        <DropdownMenuItem
          variant={compact ? 'status-row' : undefined}
          className={compact ? 'mx-2 mb-2 h-auto min-h-7' : undefined}
          onSelect={onOpenSettings}
        >
          {compact ? (
            <span className="flex min-w-0 items-center gap-2">
              <UserPlus className="size-3.5 shrink-0" />
              <span className="wrap-anywhere">{label}</span>
            </span>
          ) : (
            <>
              <UserPlus className="size-3.5" />
              {label}
            </>
          )}
        </DropdownMenuItem>
      </>
    )
  }
  return (
    <>
      <AccountSwitchList heading={heading} compact={compact}>
        {children}
      </AccountSwitchList>
      <DropdownMenuSeparator className={compact ? 'mx-2' : undefined} />
      <DropdownMenuItem
        variant={compact ? 'status-row' : undefined}
        className={compact ? 'mx-2 mb-2 h-auto min-h-7 wrap-anywhere' : undefined}
        onSelect={onOpenSettings}
      >
        {t('auto.components.status.bar.StatusBar.75ded02687', 'Manage Accounts…')}
      </DropdownMenuItem>
    </>
  )
}

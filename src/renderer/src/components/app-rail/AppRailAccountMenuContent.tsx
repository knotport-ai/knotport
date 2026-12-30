import React from 'react'
import { CircleUserRound, IdCard, Link2, Loader2, LogIn, LogOut, Settings } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { AccountAvatar } from '@/components/knotport-profiles/AccountAvatar'
import { usePeople } from '@/components/people/use-people'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut
} from '@/components/ui/dropdown-menu'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import {
  QuickTipsMenuItem,
  type HelpMenuController,
  type SetupMilestones
} from '@/components/sidebar/chrome/help-menu-controller'
import { RAIL_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import {
  STATUS_POPOVER_META_TEXT,
  STATUS_POPOVER_ROW_TITLE
} from '@/components/status-bar/popover/status-popover-parts'
import { cn } from '@/lib/class-names'
import { copyAccountInviteLink } from './account-invite-link'
import { refocusTriggerIfFocusLost } from './app-rail-menu-focus'
import type { AppRailAccount } from './AppRailAccountMenu'

export type AppRailAccountMenuContentProps = {
  account: AppRailAccount | null
  help: HelpMenuController
  milestones: SetupMilestones | null
  settingsActive: boolean
  settingsLabel: string
  onOpenSettings: () => void
  onOpenMyCard?: () => void
  onRequestSignOut: () => void
  onClose?: () => void
  triggerRef: React.RefObject<HTMLButtonElement | null>
  viewAtOpenRef: React.RefObject<string | null>
}

export function AppRailAccountMenuContent({
  account,
  help,
  milestones,
  settingsActive,
  settingsLabel,
  onOpenSettings,
  onOpenMyCard,
  onRequestSignOut,
  onClose,
  triggerRef,
  viewAtOpenRef
}: AppRailAccountMenuContentProps): React.JSX.Element {
  const t = useTranslate()
  const canSignIn = useAppStore((s) => s.knotportProfileAuthStatus?.configured === true)
  const reconnect = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'reconnect-required')
  const signingIn = useAppStore((s) => Boolean(s.knotportProfileSignInProgress))
  const cloud = useAppStore((s) => s.knotportProfileAuthStatus?.cloud)
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople =
    peopleSnapshot.kind === 'ready' && peopleSnapshot.accountId === cloud?.userId
      ? peopleSnapshot
      : null
  const inviteIdentifier =
    cloud?.self?.knotportId?.trim().replace(/^@+/, '') ||
    readyPeople?.myHandle?.replace(/^@/, '') ||
    cloud?.userId ||
    ''
  const settingsShortcut = useOptionalShortcutLabel('app.settings')

  const openAccountSettings = (sectionId?: 'knotport-account-profile'): void => {
    const state = useAppStore.getState()
    state.openSettingsTarget({
      pane: 'knotport-account',
      repoId: null,
      ...(sectionId ? { sectionId } : {})
    })
    state.openSettingsPage()
  }

  const handleOpenMyCard = (): void => {
    if (onOpenMyCard) {
      onOpenMyCard()
      return
    }
    openAccountSettings('knotport-account-profile')
  }

  const showAccountBlock = Boolean(account) || canSignIn

  return (
    <DropdownMenuContent
      {...RAIL_POPOVER_PLACEMENT}
      surface="status"
      className="w-60"
      onCloseAutoFocus={(event) => {
        if (
          useAppStore.getState().activeView === 'settings' &&
          viewAtOpenRef.current !== 'settings'
        ) {
          event.preventDefault()
        }
        refocusTriggerIfFocusLost(triggerRef.current)
      }}
    >
      {account ? (
        <div className="flex h-11 min-w-0 items-center gap-2.5 px-2">
          <AccountAvatar
            avatar={cloud?.self?.avatar}
            fallbackSeed={cloud?.userId}
            name={account.name}
            className="size-7 text-3xs"
          />
          <div className="min-w-0 flex-1">
            <div className={STATUS_POPOVER_ROW_TITLE} title={account.name}>
              {account.name}
            </div>
            {account.email && account.email !== account.name ? (
              <div className={cn('text-muted-foreground', STATUS_POPOVER_META_TEXT)}>
                <SmartTruncate
                  mode="email"
                  text={account.email}
                  // One Escape closes the menu, whether or not the email is showing whole.
                  onTooltipEscape={onClose}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : canSignIn ? (
        <DropdownMenuItem
          disabled={signingIn}
          onSelect={() => void useAppStore.getState().connectCurrentKnotportProfile()}
        >
          {signingIn ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <LogIn className="size-3.5" />
          )}
          {signingIn
            ? t('auto.components.KnotportSignInProgress.signingIn', 'Signing in…')
            : reconnect
              ? t('auto.components.settings.knotportAccount.signInAgain', 'Sign in again')
              : t('appRail.signInOrCreateAccount', 'Sign in or create account')}
        </DropdownMenuItem>
      ) : null}

      {account ? (
        <>
          <DropdownMenuItem onSelect={handleOpenMyCard}>
            <IdCard className="size-3.5" />
            {t('appRail.myCard', 'My Card')}
          </DropdownMenuItem>
          {inviteIdentifier ? (
            <DropdownMenuItem onSelect={() => void copyAccountInviteLink(inviteIdentifier, t)}>
              <Link2 className="size-3.5" />
              {t('appRail.inviteLink', 'Invite link')}
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}

      {showAccountBlock ? (
        <DropdownMenuItem onSelect={() => openAccountSettings()}>
          <CircleUserRound className="size-3.5" />
          {t('appRail.accountSettings', 'Account settings')}
        </DropdownMenuItem>
      ) : null}

      {showAccountBlock ? <DropdownMenuSeparator /> : null}
      <QuickTipsMenuItem milestones={milestones} progress="badge" />
      <DropdownMenuItem
        onSelect={onOpenSettings}
        aria-current={settingsActive ? 'page' : undefined}
      >
        <Settings className="size-3.5" />
        {settingsLabel}
        {settingsShortcut ? <DropdownMenuShortcut>{settingsShortcut}</DropdownMenuShortcut> : null}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {help.items}
      {account || reconnect ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onRequestSignOut}>
            <LogOut className="size-3.5" />
            {t('auto.components.settings.knotportAccount.signOut', 'Sign out')}
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  )
}

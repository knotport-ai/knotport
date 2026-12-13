import React from 'react'
import {
  Check,
  CircleUserRound,
  IdCard,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Settings,
  UserPlus,
  X
} from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import {
  AccountAvatar,
  useEffectiveSavedAccounts
} from '@/components/knotport-profiles/AccountAvatar'
import { usePeople } from '@/components/people/use-people'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut
} from '@/components/ui/dropdown-menu'
import {
  QuickTipsMenuItem,
  type HelpMenuController,
  type SetupMilestones
} from '@/components/sidebar/chrome/help-menu-controller'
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
  triggerRef,
  viewAtOpenRef
}: AppRailAccountMenuContentProps): React.JSX.Element {
  const t = useTranslate()
  const canSignIn = useAppStore((s) => s.knotportProfileAuthStatus?.configured === true)
  const reconnect = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'reconnect-required')
  const signingIn = useAppStore((s) => Boolean(s.knotportProfileSignInProgress))
  const cloud = useAppStore((s) => s.knotportProfileAuthStatus?.cloud)
  const savedAccounts = useEffectiveSavedAccounts()
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople = peopleSnapshot.kind === 'ready' ? peopleSnapshot : null
  const activeSaved = savedAccounts.find((entry) => entry.isActive) ?? null
  const inviteIdentifier =
    activeSaved?.knotportId?.trim().replace(/^@+/, '') ||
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

  const showAccountBlock = savedAccounts.length > 0 || Boolean(account) || canSignIn

  return (
    <DropdownMenuContent
      side="right"
      align="end"
      sideOffset={8}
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
      {savedAccounts.length > 0 ? (
        savedAccounts.map((entry) => {
          const name = entry.displayName?.trim() || entry.email
          const subtitle = entry.knotportId
            ? `@${entry.knotportId}`
            : entry.email !== name
              ? entry.email
              : undefined
          return (
            <DropdownMenuItem
              key={entry.userId}
              data-saved-account-item={entry.userId}
              className="group/acct"
              onSelect={() => {
                if (entry.needsReconnect) {
                  void useAppStore.getState().connectAnotherKnotportAccount()
                } else if (!entry.isActive) {
                  void useAppStore.getState().switchKnotportAccount(entry.userId)
                } else {
                  openAccountSettings()
                }
              }}
            >
              <AccountAvatar
                avatar={entry.avatar}
                fallbackSeed={entry.userId}
                name={name}
                className="size-6 text-3xs"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-semibold" title={name}>
                  {name}
                </div>
                {subtitle ? (
                  <div className="truncate text-2xs text-muted-foreground" title={subtitle}>
                    {subtitle}
                  </div>
                ) : null}
              </div>
              {entry.needsReconnect ? (
                <span className="ml-auto shrink-0 rounded-full border border-border px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                  {t('settings.knotportAccount.reconnectBadge', 'Reconnect')}
                </span>
              ) : entry.isActive ? (
                <Check className="ml-auto size-3.5 shrink-0 text-foreground" aria-hidden />
              ) : null}
              {!entry.isActive ? (
                <button
                  type="button"
                  data-remove-saved-account={entry.userId}
                  title={t('settings.knotportAccount.removeFromDevice', 'Remove from this device')}
                  aria-label={t(
                    'settings.knotportAccount.removeFromDeviceNamed',
                    'Remove {{name}} from this device',
                    { name }
                  )}
                  className={
                    entry.needsReconnect
                      ? 'ml-1 flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground'
                      : 'ml-auto flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 opacity-0 transition-opacity group-hover/acct:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100'
                  }
                  onPointerDown={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                  }}
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    void useAppStore.getState().signOutKnotportAccount(entry.userId)
                  }}
                >
                  <X className="size-3" aria-hidden />
                </button>
              ) : null}
            </DropdownMenuItem>
          )
        })
      ) : account ? (
        <div className="flex min-w-0 items-center gap-2 px-1.5 py-1.5">
          <AccountAvatar
            fallbackSeed={cloud?.userId}
            name={account.name}
            className="size-6 text-3xs"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-semibold" title={account.name}>
              {account.name}
            </div>
            {account.email && account.email !== account.name ? (
              <div className="truncate text-2xs text-muted-foreground" title={account.email}>
                {account.email}
              </div>
            ) : null}
          </div>
          <Check className="ml-auto size-3.5 shrink-0 text-foreground" aria-hidden />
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
              : t('appRail.signIn', 'Sign in')}
        </DropdownMenuItem>
      ) : null}

      {(savedAccounts.length > 0 || account) && canSignIn ? (
        <DropdownMenuItem
          disabled={signingIn}
          onSelect={() => void useAppStore.getState().connectAnotherKnotportAccount()}
        >
          {signingIn ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <UserPlus className="size-3.5" />
          )}
          {signingIn
            ? t('auto.components.KnotportSignInProgress.signingIn', 'Signing in…')
            : t('settings.knotportAccount.addAnotherAccount', 'Add another account')}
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
      {account ? (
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

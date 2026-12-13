import { useState } from 'react'
import { Check, ExternalLink, Loader2, UserPlus } from 'lucide-react'
import {
  AccountAvatar,
  useEffectiveSavedAccounts
} from '@/components/knotport-profiles/AccountAvatar'
import {
  KnotportSignInButton,
  KnotportSignInWaitNotice
} from '@/components/knotport-profiles/KnotportSignInProgress'
import { usePeople } from '@/components/people/use-people'
import { StatusBadge } from '@/components/ui/status-badge'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'

async function runWithBusyUser(
  userId: string,
  setBusyUserId: (next: string | null) => void,
  action: () => Promise<unknown>
): Promise<void> {
  setBusyUserId(userId)
  try {
    await action()
  } finally {
    setBusyUserId(null)
  }
}

export function KnotportSavedAccountsCard({
  onRequestSignOutActive
}: {
  onRequestSignOutActive: (userId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const authStatus = useAppStore((s) => s.knotportProfileAuthStatus)
  const signingIn = useAppStore((s) => Boolean(s.knotportProfileSignInProgress))
  const canConnect = authStatus?.configured === true
  const connected = authStatus?.state === 'connected'
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople = peopleSnapshot.kind === 'ready' ? peopleSnapshot : null
  const savedAccounts = useEffectiveSavedAccounts({
    activeHandle: readyPeople?.myHandle
  })

  const [busyUserId, setBusyUserId] = useState<string | null>(null)

  const handleSwitch = async (userId: string, needsReconnect: boolean): Promise<void> => {
    if (busyUserId) {
      return
    }
    if (needsReconnect) {
      await useAppStore.getState().connectAnotherKnotportAccount()
      return
    }
    await runWithBusyUser(userId, setBusyUserId, () =>
      useAppStore.getState().switchKnotportAccount(userId)
    )
  }

  const handleSignOutSaved = async (userId: string, isActive: boolean): Promise<void> => {
    if (busyUserId) {
      return
    }
    if (isActive && savedAccounts.length <= 1) {
      onRequestSignOutActive(userId)
      return
    }
    await runWithBusyUser(userId, setBusyUserId, () =>
      useAppStore.getState().signOutKnotportAccount(userId)
    )
  }

  return (
    <SettingsGroup
      id="knotport-accounts-on-mac"
      title={t('settings.knotportAccount.accountsOnMac', 'Accounts on this Mac')}
      description={t(
        'settings.knotportAccount.accountsOnMacDescription',
        'Switch between personal and team Knotport accounts instantly without restarting.'
      )}
      action={
        connected || savedAccounts.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-add-another-account=""
            disabled={!canConnect || signingIn}
            onClick={() => void useAppStore.getState().connectAnotherKnotportAccount()}
          >
            {signingIn ? <Loader2 className="animate-spin" /> : <UserPlus />}
            {signingIn
              ? t('auto.components.KnotportSignInProgress.signingIn', 'Signing in…')
              : t('settings.knotportAccount.addAnotherAccount', 'Add another account')}
          </Button>
        ) : null
      }
    >
      {savedAccounts.map((entry) => {
        const name = entry.displayName?.trim() || entry.email
        const subline = entry.knotportId
          ? `@${entry.knotportId} · ${entry.email}`
          : entry.email !== name
            ? entry.email
            : t('settings.knotportAccount.savedSessionLabel', 'Saved on this Mac')
        const isBusy = busyUserId === entry.userId

        return (
          <div
            key={entry.userId}
            data-settings-row=""
            data-saved-account-row={entry.userId}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <div className="flex min-w-0 items-center gap-3">
              <AccountAvatar
                avatar={entry.avatar}
                fallbackSeed={entry.userId}
                name={name}
                className="size-9 text-xs"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-medium text-foreground">{name}</p>
                  {entry.needsReconnect ? (
                    <StatusBadge tone="warning">
                      {t('settings.knotportAccount.reconnectBadge', 'Reconnect')}
                    </StatusBadge>
                  ) : entry.isActive ? (
                    <StatusBadge tone="success">
                      <Check className="size-3" />
                      {t('settings.knotportAccount.activeBadge', 'Active')}
                    </StatusBadge>
                  ) : null}
                </div>
                <p className="truncate text-xs text-muted-foreground">{subline}</p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {!entry.isActive || entry.needsReconnect ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-switch-account={entry.userId}
                  disabled={isBusy || (entry.needsReconnect && !canConnect)}
                  onClick={() => void handleSwitch(entry.userId, Boolean(entry.needsReconnect))}
                >
                  {isBusy ? <Loader2 className="animate-spin" /> : null}
                  {entry.needsReconnect
                    ? t('settings.knotportAccount.reconnectAction', 'Reconnect')
                    : t('settings.knotportAccount.switchAction', 'Switch')}
                </Button>
              ) : null}
              <Button
                type="button"
                variant={entry.isActive ? 'outline' : 'ghost'}
                size="sm"
                data-sign-out-account={entry.userId}
                disabled={isBusy}
                onClick={() => void handleSignOutSaved(entry.userId, entry.isActive)}
              >
                {t('auto.components.settings.knotportAccount.signOut', 'Sign out')}
              </Button>
            </div>
          </div>
        )
      })}

      {!connected ? (
        <div data-settings-row="" className="space-y-3 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                {t(
                  'settings.knotportAccount.webChannelsTitle',
                  'Sign in via knotport.com or connected channels'
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  'settings.knotportAccount.webChannelsDescription',
                  'Continue in your browser with Google, GitHub, Apple, or email.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <KnotportSignInButton size="sm" disabled={!canConnect}>
                {authStatus?.state === 'reconnect-required'
                  ? t('auto.components.settings.knotportAccount.signInAgain', 'Sign in again')
                  : t('auto.components.settings.knotportAccount.signIn', 'Sign in to Knotport')}
              </KnotportSignInButton>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void useAppStore.getState().openKnotportAccountPortal('login')}
              >
                <ExternalLink />
                {t('settings.knotportAccount.openSignInPortal', 'Open knotport.com')}
              </Button>
            </div>
          </div>
          <KnotportSignInWaitNotice />
        </div>
      ) : signingIn ? (
        <div data-settings-row="" className="py-3">
          <KnotportSignInWaitNotice />
        </div>
      ) : null}
    </SettingsGroup>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { Check, ExternalLink, Globe, KeyRound, Laptop, Mail, ShieldCheck } from 'lucide-react'
import { StatusBadge } from '@/components/ui/status-badge'
import {
  SettingsGroup,
  SettingsGroupSubsection
} from '@/components/settings/section-layout/SettingsGroup'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type {
  PeopleAccountSecurityOverview,
  PeopleAccountSessionSummary
} from '../../../../../../shared/conversations/people'
import {
  KnotportActiveDeviceRow,
  confirmDeviceEntry,
  revokeSessionEntry
} from './KnotportActiveDeviceRow'
import { KnotportDeviceSelfConfirmation } from './KnotportDeviceSelfConfirmation'

const IDENTITY_METHODS = [
  { id: 'google', icon: Globe },
  { id: 'github', icon: KeyRound },
  { id: 'apple', icon: ShieldCheck },
  { id: 'email', icon: Mail }
] as const

function identityMethodLabel(
  id: (typeof IDENTITY_METHODS)[number]['id'],
  t: ReturnType<typeof useTranslate>
): string {
  switch (id) {
    case 'google':
      return t('settings.knotportAccount.providerGoogle', 'Google')
    case 'github':
      return t('settings.knotportAccount.providerGitHub', 'GitHub')
    case 'apple':
      return t('settings.knotportAccount.providerApple', 'Apple')
    case 'email':
      return t('settings.knotportAccount.providerEmail', 'Email')
  }
}

export function KnotportSecurityDevicesCard(): React.JSX.Element | null {
  const t = useTranslate()
  const cloud = useAppStore((s) => s.knotportProfileAuthStatus?.cloud)
  const [security, setSecurity] = useState<PeopleAccountSecurityOverview | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [confirmingDeviceId, setConfirmingDeviceId] = useState<string | null>(null)

  const loadSecurity = useCallback(async () => {
    if (typeof window.api?.people?.accountSecurity !== 'function') {
      setSecurity({ available: false })
      return
    }
    try {
      const result = await window.api.people.accountSecurity()
      setSecurity(result.ok ? result.value : { available: false })
    } catch {
      setSecurity({ available: false })
    }
  }, [])

  useEffect(() => {
    if (!cloud?.userId) {
      return
    }
    setSecurity(null)
    void loadSecurity()
  }, [cloud?.userId, loadSecurity])

  if (!cloud) {
    return null
  }

  const handleRevokeSession = async (session: PeopleAccountSessionSummary): Promise<void> => {
    if (revokingId || confirmingDeviceId || session.current) {
      return
    }
    await revokeSessionEntry({ sessionId: session.id, setRevokingId, setSecurity, t })
  }

  const handleConfirmDevice = async (session: PeopleAccountSessionSummary): Promise<void> => {
    if (confirmingDeviceId || revokingId || session.current) {
      return
    }
    await confirmDeviceEntry({ deviceId: session.deviceId, setConfirmingDeviceId, setSecurity, t })
  }

  const detailed = security?.available === true ? security : null
  const currentDevicePendingReview = Boolean(
    detailed &&
    (detailed.deviceAuthorizationState === 'pending_review' || !detailed.canManageOtherSessions)
  )

  return (
    <SettingsGroup
      id="knotport-account-security"
      title={t('settings.knotportAccount.securityTitle', 'Sign-in methods and active devices')}
      description={t(
        'settings.knotportAccount.securityDescription',
        'Connected login providers and devices signed in to this Knotport account.'
      )}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-manage-on-knotport=""
          onClick={() => void useAppStore.getState().openKnotportAccountPortal('security')}
        >
          <ExternalLink />
          {t('settings.knotportAccount.manageOnKnotport', 'Manage on knotport.com')}
        </Button>
      }
    >
      {IDENTITY_METHODS.map(({ id, icon: Icon }) => {
        const label = identityMethodLabel(id, t)
        const linkedProvider = detailed?.providers.find((entry) => entry.provider === id)
        const isEmail = id === 'email'
        const emailAddress = detailed?.email.address || cloud.email
        const connected = isEmail ? Boolean(emailAddress) : Boolean(linkedProvider)

        let subtitle: string
        if (isEmail) {
          const passwordLine = detailed
            ? detailed.password.set
              ? t('settings.knotportAccount.passwordSet', 'Password enabled')
              : t('settings.knotportAccount.emailCodeOnly', 'Email verification code')
            : null
          subtitle = [emailAddress, passwordLine].filter(Boolean).join(' · ')
        } else if (linkedProvider) {
          subtitle = linkedProvider.username
            ? `@${linkedProvider.username}${linkedProvider.email ? ` · ${linkedProvider.email}` : ''}`
            : linkedProvider.email ||
              t('settings.knotportAccount.providerLinked', 'Connected to your account')
        } else if (detailed) {
          subtitle = t('settings.knotportAccount.providerNotLinked', 'Not connected')
        } else {
          subtitle = t(
            'settings.knotportAccount.providerManageOnWeb',
            'View or connect on knotport.com'
          )
        }

        return (
          <div
            key={id}
            data-settings-row=""
            data-signin-method={id}
            className="flex flex-wrap items-center justify-between gap-3 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
                <Icon className="size-4" aria-hidden />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{label}</p>
                <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
              </div>
            </div>
            {connected ? (
              <StatusBadge tone="success">
                <Check className="size-3" />
                {t('settings.knotportAccount.connectedBadge', 'Connected')}
              </StatusBadge>
            ) : detailed ? (
              <StatusBadge tone="neutral">
                {t('settings.knotportAccount.notConnectedBadge', 'Not connected')}
              </StatusBadge>
            ) : (
              <StatusBadge variant="tag">
                {t('settings.knotportAccount.manageOnWebBadge', 'Manage on web')}
              </StatusBadge>
            )}
          </div>
        )
      })}

      <SettingsGroupSubsection
        title={t('settings.knotportAccount.activeDevicesTitle', 'Active devices')}
        description={t(
          'settings.knotportAccount.activeDevicesDescription',
          'Sessions currently signed in to your account.'
        )}
      >
        {detailed && currentDevicePendingReview ? (
          <KnotportDeviceSelfConfirmation
            email={detailed.email.address}
            passwordSet={detailed.password.set}
            onConfirmed={() => {
              void loadSecurity()
              void window.api.people.refresh()
            }}
          />
        ) : null}
        {detailed && detailed.sessions.length > 0 ? (
          detailed.sessions.map((session) => (
            <KnotportActiveDeviceRow
              key={session.id}
              session={session}
              currentDevicePendingReview={currentDevicePendingReview}
              canManageOtherSessions={detailed.canManageOtherSessions}
              isRevoking={revokingId === session.id}
              isConfirming={confirmingDeviceId === session.deviceId}
              onRevoke={() => void handleRevokeSession(session)}
              onConfirm={() => void handleConfirmDevice(session)}
            />
          ))
        ) : (
          <div
            data-settings-row=""
            className="flex flex-wrap items-center justify-between gap-3 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
                <Laptop className="size-4" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-foreground">
                    {t('settings.knotportAccount.thisMacSession', 'Knotport Desktop on this Mac')}
                  </p>
                  <StatusBadge variant="tag">
                    {t('settings.knotportAccount.thisDeviceBadge', 'This device')}
                  </StatusBadge>
                  {currentDevicePendingReview ? (
                    <StatusBadge tone="warning">
                      {t('settings.knotportAccount.pendingReviewBadge', 'Pending review')}
                    </StatusBadge>
                  ) : null}
                </div>
                <p className="truncate text-xs text-muted-foreground">{cloud.email}</p>
              </div>
            </div>
          </div>
        )}
      </SettingsGroupSubsection>
    </SettingsGroup>
  )
}

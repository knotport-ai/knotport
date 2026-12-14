import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  ExternalLink,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  Mail,
  ShieldCheck
} from 'lucide-react'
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
import type { KnotportProfileCloudSummary } from '../../../../../../shared/knotport-profiles/knotport-profiles'
import {
  KnotportActiveDeviceRow,
  confirmDeviceEntry,
  revokeSessionEntry
} from './KnotportActiveDeviceRow'
import { KnotportDeviceSelfConfirmation } from './KnotportDeviceSelfConfirmation'
import {
  deviceConfirmationAccountScope,
  deviceConfirmationForOverview
} from './device-confirmation-memory'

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
  const auth = useAppStore((s) => s.knotportProfileAuthStatus)
  const scope = deviceConfirmationAccountScope(auth)
  return scope && auth?.cloud ? (
    <SecurityDevices key={scope} scope={scope} cloud={auth.cloud} />
  ) : null
}

function needsDeviceConfirmation(
  overview: Extract<PeopleAccountSecurityOverview, { available: true }>
): boolean {
  return overview.deviceAuthorizationState === 'pending_review' || !overview.canManageOtherSessions
}

function SecurityDevices({
  scope,
  cloud
}: {
  scope: string
  cloud: KnotportProfileCloudSummary
}): React.JSX.Element {
  const t = useTranslate()
  const [security, setSecurity] = useState<PeopleAccountSecurityOverview | null>(null)
  const [confirmation, setConfirmation] =
    useState<ReturnType<typeof deviceConfirmationForOverview>>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [confirmingDeviceId, setConfirmingDeviceId] = useState<string | null>(null)
  const lastLoad = useRef(0)

  const loadSecurity = useCallback(async () => {
    const load = ++lastLoad.current
    if (typeof window.api?.people?.accountSecurity !== 'function') {
      setSecurity({ available: false })
      setLoading(false)
      return
    }
    setLoading(true)
    const result = await Promise.resolve()
      .then(() => window.api.people.accountSecurity())
      .catch(() => null)
    if (
      lastLoad.current !== load ||
      deviceConfirmationAccountScope(useAppStore.getState().knotportProfileAuthStatus) !== scope
    ) {
      return
    }
    const overview = result?.ok ? result.value : { available: false as const }
    setConfirmation(
      overview.available
        ? deviceConfirmationForOverview(scope, overview, needsDeviceConfirmation(overview))
        : null
    )
    setSecurity(overview)
    setLoadFailed(!overview.available)
    setLoading(false)
  }, [scope])

  useEffect(() => {
    const request = lastLoad
    void loadSecurity()
    return () => {
      request.current++
    }
  }, [loadSecurity])

  const refreshSecurityAndPeople = useCallback(() => {
    void loadSecurity()
    void window.api.people.refresh().catch(() => {})
  }, [loadSecurity])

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
  const currentDevicePendingReview = Boolean(detailed && needsDeviceConfirmation(detailed))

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
        {loadFailed ? (
          <div className="flex flex-wrap items-center gap-2 py-2">
            <p role="status" className="text-xs text-muted-foreground">
              {t(
                'settings.knotportAccount.securityLoadFailed',
                'Could not load sign-in methods and active devices.'
              )}
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={loading}
              onClick={() => void loadSecurity()}
            >
              {loading ? <Loader2 className="animate-spin" /> : null}
              {t('settings.knotportAccount.securityRetry', 'Retry')}
            </Button>
          </div>
        ) : null}
        {detailed && currentDevicePendingReview && confirmation ? (
          <KnotportDeviceSelfConfirmation
            key={confirmation.key}
            email={detailed.email.address}
            passwordSet={detailed.password.set}
            flow={confirmation.flow}
            refreshing={loading}
            onSecurityChanged={refreshSecurityAndPeople}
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

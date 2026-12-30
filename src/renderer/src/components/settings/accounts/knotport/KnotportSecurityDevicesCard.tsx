import { useCallback, useLayoutEffect, useState } from 'react'
import { Check, ExternalLink, Globe, KeyRound, Laptop, Mail, ShieldCheck } from 'lucide-react'
import { Skeleton, SkeletonLine } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { SwapLabel } from '@/components/ui/swap-label'
import { useRememberedRowCount } from '@/components/settings/section-layout/use-remembered-row-count'
import {
  SettingsGroup,
  SettingsGroupSubsection
} from '@/components/settings/section-layout/SettingsGroup'
import { Button } from '@/components/ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useCachedAsync } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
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
  deviceConfirmationForOverview,
  lastDeviceConfirmation,
  securityOverviews,
  useSignInNumber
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
  const signIn = useSignInNumber()
  return scope && auth?.cloud ? (
    <SecurityDevices key={`${signIn} ${scope}`} scope={scope} signIn={signIn} cloud={auth.cloud} />
  ) : null
}

function canReadSecurity(): boolean {
  return typeof window.api?.people?.accountSecurity === 'function'
}

async function readSecurity(): Promise<PeopleAccountSecurityOverview> {
  if (!canReadSecurity()) {
    return { available: false }
  }
  const result = await window.api.people.accountSecurity()
  if (!result.ok) {
    throw new Error(`Could not read account security: ${result.error.kind}`)
  }
  return result.value
}

function needsDeviceConfirmation(
  overview: Extract<PeopleAccountSecurityOverview, { available: true }>
): boolean {
  return overview.deviceAuthorizationState === 'pending_review' || !overview.canManageOtherSessions
}

function DeviceSkeletonRow({ index }: { index: number }): React.JSX.Element {
  return (
    <div data-settings-row="" className="py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        <Skeleton className="size-4 shrink-0 self-start" />
        <div className="min-w-0">
          <div className="text-sm">
            <SkeletonLine width={index % 2 === 0 ? 176 : 144} />
          </div>
          <div className="text-xs">
            <SkeletonLine width={index % 2 === 0 ? 208 : 240} />
          </div>
        </div>
      </div>
    </div>
  )
}

function SecurityDevices({
  scope,
  signIn,
  cloud
}: {
  scope: string
  signIn: number
  cloud: KnotportProfileCloudSummary
}): React.JSX.Element {
  const t = useTranslate()
  const {
    data: security,
    loading,
    refreshing,
    error,
    upToDate,
    refresh,
    update
  } = useCachedAsync(
    securityOverviews,
    { host: LOCAL_EXECUTION_HOST_ID, key: `${signIn} ${scope}` },
    readSecurity
  )
  // Remembered permissions show at once, but nothing acts on them until the account answers again.
  const verified = upToDate && error === null
  const loadFailed = error !== null || (security?.available === false && canReadSecurity())
  const [confirmation, setConfirmation] = useState<
    ReturnType<typeof deviceConfirmationForOverview>
  >(() => (security?.available ? lastDeviceConfirmation(scope, security) : null))
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [confirmingDeviceId, setConfirmingDeviceId] = useState<string | null>(null)

  // Before paint, so the confirmation arrives together with the devices it is about.
  useLayoutEffect(() => {
    if (verified && security) {
      setConfirmation(
        security.available
          ? deviceConfirmationForOverview(scope, security, needsDeviceConfirmation(security))
          : null
      )
    }
  }, [scope, security, verified])

  const refreshSecurityAndPeople = useCallback(() => {
    void refresh()
    void window.api.people.refresh().catch(() => {})
  }, [refresh])
  const change = { updateSecurity: update, readAgain: () => void refresh(), t }

  const handleRevokeSession = async (session: PeopleAccountSessionSummary): Promise<void> => {
    if (!verified || revokingId || confirmingDeviceId || session.current) {
      return
    }
    await revokeSessionEntry({ ...change, sessionId: session.id, setRevokingId })
  }

  const handleConfirmDevice = async (session: PeopleAccountSessionSummary): Promise<void> => {
    if (!verified || confirmingDeviceId || revokingId || session.current) {
      return
    }
    await confirmDeviceEntry({ ...change, deviceId: session.deviceId, setConfirmingDeviceId })
  }

  const detailed = security?.available === true ? security : null
  // With no devices listed, this computer's own row stands in.
  const devicePlaces =
    useRememberedRowCount(
      'knotport-account:devices',
      detailed !== null,
      Math.max(detailed?.sessions.length ?? 0, 1)
    ) ?? 1
  const currentDevicePendingReview = Boolean(detailed && needsDeviceConfirmation(detailed))

  return (
    <SettingsGroup
      id="knotport-account-security"
      title={t('settings.knotportAccount.securityTitle', 'Account security')}
      description={t(
        'settings.knotportAccount.securityDescription',
        'Review sign-in methods and active devices.'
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
              <div className="flex size-4 shrink-0 items-center justify-center self-start pt-0.5 text-muted-foreground">
                <Icon className="size-4" aria-hidden />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{label}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {loading && !connected ? <SkeletonLine width={144} /> : subtitle}
                </p>
              </div>
            </div>
            <SwapLabel
              align="end"
              active={
                connected ? 'connected' : detailed ? 'notConnected' : loading ? 'loading' : 'web'
              }
              options={{
                connected: (
                  <StatusBadge tone="success">
                    <Check className="size-3" />
                    {t('settings.knotportAccount.connectedBadge', 'Connected')}
                  </StatusBadge>
                ),
                notConnected: (
                  <StatusBadge tone="neutral">
                    {t('settings.knotportAccount.notConnectedBadge', 'Not connected')}
                  </StatusBadge>
                ),
                web: (
                  <StatusBadge variant="tag">
                    {t('settings.knotportAccount.manageOnWebBadge', 'Manage on web')}
                  </StatusBadge>
                ),
                loading: <Skeleton shape="control" className="h-5 w-20" />
              }}
            />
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
          <div className="flex flex-wrap items-center gap-3 py-2">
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
              busy={refreshing}
              onClick={() => void refresh()}
            >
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
            refreshing={!verified || refreshing}
            onSecurityChanged={refreshSecurityAndPeople}
          />
        ) : null}
        {loading ? (
          Array.from({ length: devicePlaces }, (_, index) => (
            <DeviceSkeletonRow key={index} index={index} />
          ))
        ) : detailed && detailed.sessions.length > 0 ? (
          detailed.sessions.map((session) => (
            <KnotportActiveDeviceRow
              key={session.id}
              session={session}
              currentDevicePendingReview={currentDevicePendingReview}
              canManageOtherSessions={detailed.canManageOtherSessions}
              verified={verified}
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
              <div className="flex size-4 shrink-0 items-center justify-center self-start pt-0.5 text-muted-foreground">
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
                <SmartTruncate
                  mode="email"
                  text={cloud.email}
                  className="text-xs text-muted-foreground"
                />
              </div>
            </div>
          </div>
        )}
      </SettingsGroupSubsection>
    </SettingsGroup>
  )
}

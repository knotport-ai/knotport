import { useEffect, useRef, useState, type ComponentType } from 'react'
import { CircleUserRound, Files, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useKnotportProfileAuthStatusRefresh } from '@/components/knotport-profiles/use-knotport-profile-auth-status-refresh'
import { DeleteAccountSection } from '@/components/settings/advanced/account-deletion/DeleteAccountSection'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { cn } from '@/lib/class-names'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { KnotportProfileSignOutConfirmDialog } from '../../../knotport-profiles/KnotportProfileSignOutConfirmDialog'
import {
  KnotportSignInButton,
  KnotportSignInWaitNotice
} from '../../../knotport-profiles/KnotportSignInProgress'
import { isKnotportCloudConsoleAvailable } from '../../../../../../shared/knotport-cloud-console'
import {
  getDesktopReportingOrgIds,
  getKnotportCloudTeamCapabilities
} from '../../../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { knotportAccountBenefits } from '../../../../../../shared/knotport-profiles/knotport-account-benefits'
import { KnotportConsoleRow } from './KnotportConsoleRow'
import { KnotportProfileCardSection } from './KnotportProfileCardSection'
import { KnotportProfileEditorCard } from './KnotportProfileEditorCard'
import { KnotportSavedAccountsCard } from './KnotportSavedAccountsCard'
import { KnotportSecurityDevicesCard } from './KnotportSecurityDevicesCard'
import { LinkedAccountsSettings } from './LinkedAccountsSettings'
import { PeopleSyncStatusRow } from './PeopleSyncStatusRow'
import { StatusBadge } from '@/components/ui/status-badge'

export function accountStatusCopy(
  state: 'local' | 'unconfigured' | 'connected' | 'reconnect-required' | undefined,
  email: string | undefined,
  t: Translate = translate
): string {
  if (state === 'connected') {
    return email ?? t('auto.components.settings.knotportAccount.connected', 'Connected')
  }
  if (state === 'reconnect-required') {
    return t(
      'auto.components.settings.knotportAccount.reconnectRequired',
      'Your session expired. Sign in again to use cloud features.'
    )
  }
  if (state === 'unconfigured') {
    return t(
      'auto.components.settings.knotportAccount.unavailable',
      'Knotport sign-in is unavailable in this build.'
    )
  }
  if (state === 'local') {
    return t(
      'auto.components.settings.knotportAccount.signedOut',
      'Sign in to extend Knotport with cloud features, including Artifacts and Knotport Relay.'
    )
  }
  return t('auto.components.settings.knotportAccount.checking', 'Checking account status…')
}

function AccountBenefit({
  icon: Icon,
  title,
  description,
  className
}: {
  icon: ComponentType<{ className?: string }>
  title: string
  description: string
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="space-y-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs leading-5 text-muted-foreground">{description}</p>
      </div>
    </div>
  )
}

/** A Knotport account's row: who it is, Connected, its status line, then the row's actions. */
export function KnotportAccountHeader({
  name,
  connected,
  line,
  children
}: {
  name?: string
  connected: boolean
  line: string
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div
        style={{ borderRadius: '17%' }}
        className="flex size-11 shrink-0 items-center justify-center border border-border bg-muted text-muted-foreground"
      >
        <CircleUserRound className="size-5" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">
            {name?.trim() ||
              t('auto.components.settings.knotportAccount.account', 'Knotport account')}
          </p>
          {connected ? (
            <StatusBadge tone="success">
              {t('auto.components.settings.knotportAccount.connected', 'Connected')}
            </StatusBadge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground wrap-anywhere">{line}</p>
      </div>
      {children}
    </div>
  )
}

export function KnotportAccountSettingsPane(): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const authStatus = useAppStore((state) => state.knotportProfileAuthStatus)
  const signOutCurrent = useAppStore((state) => state.signOutCurrentKnotportProfile)
  const signOutAccount = useAppStore((state) => state.signOutKnotportAccount)
  const [signOutTargetUserId, setSignOutTargetUserId] = useState<string | null>(null)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const connected = authStatus?.state === 'connected'
  const canConnect = authStatus?.configured === true
  const teamCapabilities = getKnotportCloudTeamCapabilities(authStatus)
  const benefits = knotportAccountBenefits(connected ? authStatus.capabilities : undefined)
  const policy = teamCapabilities?.teamPolicy
  const reportingOrgIds = getDesktopReportingOrgIds(teamCapabilities)
  const reportingTeams =
    authStatus?.organizations
      ?.filter(({ orgId }) => reportingOrgIds.includes(orgId))
      .map(({ name }) => name) ?? []
  const showReporting = reportingOrgIds.length > 0
  const reportingDetails = t(
    'auto.components.settings.knotportAccount.reportingDetails',
    'Device reporting details'
  )

  useKnotportProfileAuthStatusRefresh()

  // Automatically clear an expired session so stale account metadata never lingers in Settings or Profile Card.
  const clearedExpiredRef = useRef<string | null>(null)
  useEffect(() => {
    if (authStatus?.state !== 'reconnect-required') {
      return
    }
    const expiredKey = authStatus.cloud?.userId ?? authStatus.activeProfileId
    if (clearedExpiredRef.current === expiredKey) {
      return
    }
    clearedExpiredRef.current = expiredKey
    void (authStatus.cloud?.userId ? signOutAccount(authStatus.cloud.userId) : signOutCurrent())
  }, [authStatus, signOutAccount, signOutCurrent])

  const requestSignOutActive = (userId: string): void => {
    setSignOutTargetUserId(userId)
    setSignOutOpen(true)
  }

  const confirmSignOut = async (): Promise<void> => {
    if (signingOut) {
      return
    }
    setSigningOut(true)
    const targetId = signOutTargetUserId ?? authStatus?.cloud?.userId ?? null
    const result = targetId ? await signOutAccount(targetId) : await signOutCurrent()
    setSigningOut(false)
    if (result) {
      setSignOutOpen(false)
      setSignOutTargetUserId(null)
    }
  }

  return (
    <>
      <div className="space-y-3">
        {authStatus?.managedGate?.managed ? (
          <p className="text-settings-detail text-muted-foreground">
            {t(
              'auto.components.settings.knotportAccount.mdmManaged',
              'Sign-in is required on this device by your organization.'
            )}
          </p>
        ) : null}

        {policy ? (
          <div className="flex items-center gap-1 text-settings-detail text-muted-foreground">
            <p>
              {t(
                'auto.components.settings.knotportAccount.managed',
                'Your team manages some Knotport settings.'
              )}
            </p>
            {showReporting ? (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={reportingDetails}
                  >
                    <Info aria-hidden className="size-3.5" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  aria-label={reportingDetails}
                  className="w-80 max-w-[calc(100vw-2rem)]"
                >
                  <div className="space-y-2 p-3 text-sm">
                    <p>
                      {reportingTeams.length === reportingOrgIds.length
                        ? t(
                            'auto.components.settings.knotportAccount.deviceReportNamedViewers',
                            'Owners and admins at {{teams}} can view reports from this device.',
                            { teams: new Intl.ListFormat(locale).format(reportingTeams) }
                          )
                        : t(
                            'auto.components.settings.knotportAccount.deviceReportViewers',
                            'Team owners and admins can view reports from this device.'
                          )}
                    </p>
                    <p>
                      {t(
                        'auto.components.settings.knotportAccount.reportingDisclosure',
                        'The Devices view shows your Knotport version, release channel, device name, platform, update status, required plugins Knotport couldn’t install, and when the device last reported.'
                      )}
                    </p>
                  </div>
                </PopoverContent>
              </Popover>
            ) : null}
          </div>
        ) : null}

        {connected ? (
          <KnotportProfileEditorCard />
        ) : (
          <SettingsGroup bodyClassName="py-4">
            <KnotportAccountHeader
              connected={false}
              line={
                authStatus?.state === 'local' && authStatus.signedOutReason === 'account-deleted'
                  ? t(
                      'components.settings.knotportAccount.accountDeleted',
                      'This Knotport account was deleted. Sign in to use another account.'
                    )
                  : accountStatusCopy(
                      authStatus?.state === 'reconnect-required' ? 'local' : authStatus?.state,
                      undefined,
                      t
                    )
              }
            >
              <KnotportSignInButton size="sm" disabled={!canConnect}>
                {t('auto.components.settings.knotportAccount.signIn', 'Sign in to Knotport')}
              </KnotportSignInButton>
              <KnotportSignInWaitNotice className="basis-full" />
            </KnotportAccountHeader>
          </SettingsGroup>
        )}

        <KnotportProfileCardSection />

        <KnotportSavedAccountsCard onRequestSignOutActive={requestSignOutActive} />

        {connected ? <KnotportSecurityDevicesCard /> : null}

        <SettingsGroup
          id="knotport-account-sync"
          title={t('settings.knotportAccount.syncAndIntegrationsTitle', 'Sync and integrations')}
        >
          <PeopleSyncStatusRow />
          {isKnotportCloudConsoleAvailable(authStatus) ? <KnotportConsoleRow /> : null}
          {connected ? (
            <div data-settings-row="" className="py-3.5 empty:hidden">
              <LinkedAccountsSettings hostId={LOCAL_EXECUTION_HOST_ID} hostName={null} />
            </div>
          ) : null}
        </SettingsGroup>

        {/* Mobile relay and skill sharing wait for later releases, so only artifacts are listed. */}
        {benefits.artifacts ? (
          <SettingsGroup
            title={t(
              'auto.components.settings.knotportAccount.benefitsTitle',
              'Included with your account'
            )}
            bodyClassName="py-4"
          >
            <AccountBenefit
              icon={Files}
              title={t(
                'auto.components.settings.knotportAccount.artifactsTitle',
                'Artifact sharing'
              )}
              description={t(
                'auto.components.settings.knotportAccount.artifactsDescription',
                'Publish HTML and Markdown files, then manage every shared link from Knotport.'
              )}
            />
          </SettingsGroup>
        ) : null}

        {connected ? (
          <SettingsGroup
            id="knotport-account-danger-zone"
            title={t('settings.knotportAccount.accountRemovalTitle', 'Account removal')}
          >
            <DeleteAccountSection />
          </SettingsGroup>
        ) : null}
      </div>

      <KnotportProfileSignOutConfirmDialog
        open={signOutOpen}
        onOpenChange={(open) => {
          setSignOutOpen(open)
          if (!open) {
            setSignOutTargetUserId(null)
          }
        }}
        onConfirm={() => void confirmSignOut()}
        signingOut={signingOut}
      />
    </>
  )
}

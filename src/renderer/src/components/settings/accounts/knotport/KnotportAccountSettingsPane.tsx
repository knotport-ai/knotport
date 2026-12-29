import { useState, type ComponentType } from 'react'
import { CircleUserRound, Files, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useKnotportProfileAuthStatusRefresh } from '@/components/knotport-profiles/use-knotport-profile-auth-status-refresh'
import { DeleteAccountSection } from '@/components/settings/advanced/account-deletion/DeleteAccountSection'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { cn } from '@/lib/class-names'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { KnotportProfileSignOutConfirmDialog } from '../../../knotport-profiles/KnotportProfileSignOutConfirmDialog'
import { AccountBenefitList } from '../../../knotport-profiles/signed-out/AccountBenefitList'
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
import { KnotportSecurityDevicesCard } from './KnotportSecurityDevicesCard'
import { LinkedAccountsSettings } from './LinkedAccountsSettings'
import { PeopleSyncStatusRow } from './PeopleSyncStatusRow'
import { SkeletonText } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { useRememberedRowCount } from '@/components/settings/section-layout/use-remembered-row-count'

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
      'Sign in to use cloud features like Artifacts and Knotport Gateway.'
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
  line: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
      <div className="flex size-4 shrink-0 items-center justify-center self-start pt-0.5 text-muted-foreground">
        <CircleUserRound className="size-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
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
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const connected = authStatus?.state === 'connected'
  const canConnect = authStatus?.configured === true
  const checking = authStatus === null
  // The status is unknown only while the app starts. Most people without an account still see what one
  // adds, so that list keeps its place unless this computer was signed in last time.
  const wasConnected =
    useRememberedRowCount('knotport-account:signed-in', !checking, connected ? 1 : 0) === 1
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

  const confirmSignOut = async (): Promise<void> => {
    if (signingOut) {
      return
    }
    setSigningOut(true)
    const result = await signOutCurrent()
    setSigningOut(false)
    if (result) {
      setSignOutOpen(false)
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
          <KnotportProfileEditorCard key={authStatus.cloud?.userId} />
        ) : (
          <SettingsGroup bodyClassName="py-4">
            <KnotportAccountHeader
              name={
                authStatus?.state === 'local'
                  ? t(
                      'settings.knotportAccount.signInOrCreateTitle',
                      'Sign in or create a Knotport account'
                    )
                  : undefined
              }
              connected={false}
              line={
                checking ? (
                  <>
                    <span className="sr-only">{accountStatusCopy(undefined, undefined, t)}</span>
                    <SkeletonText>{accountStatusCopy('local', undefined, t)}</SkeletonText>
                  </>
                ) : authStatus.state === 'local' &&
                  authStatus.signedOutReason === 'account-deleted' ? (
                  t(
                    'components.settings.knotportAccount.accountDeleted',
                    'This Knotport account was deleted. Sign in to use another account.'
                  )
                ) : (
                  accountStatusCopy(authStatus.state, undefined, t)
                )
              }
            >
              {canConnect || (checking && !wasConnected) ? (
                <AccountBenefitList size="regular" className="basis-full" />
              ) : null}
              <div
                className="basis-full text-settings-detail text-muted-foreground"
                title={t(
                  'settings.knotportAccount.webChannelsTitle',
                  'Sign in via knotport.com or connected channels'
                )}
              >
                {t(
                  'settings.knotportAccount.webChannelsDescription',
                  'Continue in your browser with Google, GitHub, Apple, or email.'
                )}
              </div>
              <KnotportSignInButton size="sm" disabled={!canConnect}>
                {authStatus?.state === 'reconnect-required'
                  ? t('auto.components.settings.knotportAccount.signInAgain', 'Sign in again')
                  : t('accountInvite.signInOrCreate', 'Sign in or create account')}
              </KnotportSignInButton>
              <Button
                size="sm"
                variant="outline"
                disabled={!canConnect}
                onClick={() => void useAppStore.getState().openKnotportAccountPortal('login')}
              >
                {t('settings.knotportAccount.openSignInPortal', 'Open knotport.com')}
              </Button>
              <KnotportSignInWaitNotice className="basis-full" />
            </KnotportAccountHeader>
          </SettingsGroup>
        )}

        <KnotportProfileCardSection key={`card-${authStatus?.cloud?.userId}`} />

        {/* The row's gap is inside the slot, so it slides with the button. */}
        <NoticeSlot
          open={connected || authStatus?.state === 'reconnect-required'}
          className="-mt-3"
        >
          <div className="flex justify-end pt-3">
            <Button
              variant="outline"
              size="sm"
              disabled={signingOut}
              onClick={() => setSignOutOpen(true)}
            >
              {t('auto.components.settings.knotportAccount.signOut', 'Sign out')}
            </Button>
          </div>
        </NoticeSlot>

        {connected ? <KnotportSecurityDevicesCard /> : null}

        <SettingsGroup
          id="knotport-account-sync"
          title={t('settings.knotportAccount.syncAndIntegrationsTitle', 'Sync and integrations')}
        >
          <PeopleSyncStatusRow />
          <NoticeSlot open={isKnotportCloudConsoleAvailable(authStatus)}>
            <KnotportConsoleRow />
          </NoticeSlot>
          <NoticeSlot open={connected}>
            <div data-settings-row="" className="py-3.5 empty:hidden">
              <LinkedAccountsSettings hostId={LOCAL_EXECUTION_HOST_ID} hostName={null} />
            </div>
          </NoticeSlot>
        </SettingsGroup>

        {/* Mobile relay and skill sharing wait for later releases, so only artifacts are listed. */}
        {benefits.artifacts ? (
          <SettingsGroup
            title={t('auto.components.settings.knotportAccount.benefitsTitle', 'Account benefits')}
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
                'Share HTML and Markdown files and manage their links.'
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
        onOpenChange={setSignOutOpen}
        onConfirm={() => void confirmSignOut()}
        signingOut={signingOut}
      />
    </>
  )
}

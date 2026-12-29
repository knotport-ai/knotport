import type React from 'react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '../../../store/index'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useTranslate } from '@/i18n/use-translate'
import { useSettingsDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { GeneralRemoteServerUpdates } from './GeneralRemoteServerUpdates'
import { ReleaseChannelSection } from './ReleaseChannelSection'
import { UpdateDelaySetting } from './UpdateDelaySetting'
import { AutomaticUpdatesSetting } from './AutomaticUpdatesSetting'
import { isRemoteWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useNow } from '@/lib/window-activity/use-now'
import {
  getKnotportCloudTeamCapabilities,
  teamDisablesUpdatesFor
} from '../../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import { resolveAutomaticUpdateMode } from '../../../../../shared/updater/automatic-update-mode'
import { UPSTREAM_SERVICES_ENABLED } from '../../../../../shared/upstream-services/upstream-services'
import { updatesManuallyOnLinux } from '../../../../../shared/updater/manual-linux-updates'
import { getBuiltInAppIconUrl } from '../appearance/app-icon-urls'
import { ManualLinuxUpdateRow } from './ManualLinuxUpdateRow'
import { ThirdPartyCreditsRow } from './ThirdPartyCreditsRow'
import { UpdateStatusRow } from './UpdateStatusRow'
import {
  canRestartForUpdateNow,
  restartForUpdateNow
} from '@/app-shell/updates/public-update-restart'
import { useBackgroundInstallSupport } from '@/app-shell/updates/use-background-install-support'
import { getUpdateStatusRowModel } from './update-status-row-model'
import { useAppVersion } from './use-app-version'

export function GeneralUpdateSettingsSection({
  headerAction
}: { headerAction?: React.ReactNode } = {}): React.JSX.Element {
  const t = useTranslate()
  const remoteWeb = isRemoteWebClientLocation()
  const publicDesktop =
    !UPSTREAM_SERVICES_ENABLED &&
    !remoteWeb &&
    Boolean(window.api.updater.cancelPublicUpdateRestart)
  const localPlatform = window.api.platform?.get?.()
  const supportsBackgroundChecks =
    !publicDesktop || (localPlatform?.platform === 'darwin' && localPlatform.arch === 'arm64')
  const installsInBackground = useBackgroundInstallSupport(
    publicDesktop && supportsBackgroundChecks
  )
  const manualUpdates = publicDesktop && updatesManuallyOnLinux(localPlatform?.platform)
  const updateStatus = useAppStore((s) => s.updateStatus)
  // Older hosts omit error versions; retain the target for accurate failure copy. Derived state,
  // not a ref, so the render stays pure.
  const [retainedVersion, setRetainedVersion] = useState<string | null>(null)
  const nextRetainedVersion =
    'version' in updateStatus && updateStatus.version
      ? updateStatus.version
      : updateStatus.state === 'checking' ||
          updateStatus.state === 'idle' ||
          updateStatus.state === 'not-available'
        ? // Clear old targets on clean/new cycles so later check failures cannot look like stale download failures.
          null
        : retainedVersion
  if (nextRetainedVersion !== retainedVersion) {
    setRetainedVersion(nextRetainedVersion)
  }

  const appVersion = useAppVersion()
  const installTarget = useAppStore((s) => s.retainedUpdateTarget)
  const appIcon = useAppStore((s) => s.settings?.appIcon)
  const isDark = useSettingsDarkTheme()
  const automaticUpdateMode = useAppStore((s) =>
    resolveAutomaticUpdateMode(s.settings, installsInBackground !== false)
  )
  const teamPolicy = useAppStore(
    (s) => getKnotportCloudTeamCapabilities(s.knotportProfileAuthStatus)?.teamPolicy
  )
  const teamDelayDays = teamPolicy?.updateDelayDays
  const updatesDisabledByTeam = teamDisablesUpdatesFor(teamPolicy, appVersion)
  // The delay only matters when something will check: hidden when the team turns updates off, or
  // when the user turned checks off and the team neither sets a delay nor forces updates.
  const showUpdateDelay =
    !updatesDisabledByTeam &&
    !manualUpdates &&
    (publicDesktop ||
      automaticUpdateMode !== 'off' ||
      teamDelayDays !== undefined ||
      teamPolicy?.forceUpdates === true)
  const [failedRestartTarget, setFailedRestartTarget] = useState<typeof installTarget>(null)
  const showManualRestart =
    updateStatus.installOnQuit === true &&
    (updateStatus.state === 'error' ||
      (updateStatus.state === 'downloaded' &&
        !updateStatus.installing &&
        installTarget !== null &&
        failedRestartTarget === installTarget))
  const now = useNow(
    60_000,
    updateStatus.state === 'not-available' && Boolean(updateStatus.delayedUpdate)
  )
  // Hide channel switching behind Option/Alt-click because it can downgrade to unvetted builds.
  const [channelSwitcherRevealed, setChannelSwitcherRevealed] = useState(false)

  const restartToUpdate = (install: () => Promise<void>): void => {
    void install().catch((error: unknown) => {
      setFailedRestartTarget(installTarget)
      // Read the status now, not when the click happened: macOS may have staged it meanwhile.
      if (!useAppStore.getState().updateStatus.installOnQuit) {
        toast.error(
          t(
            'auto.components.UpdateCard.restartToInstallFailed',
            'Could not restart to install the update.'
          ),
          { description: error instanceof Error ? error.message : String(error) }
        )
      }
    })
  }

  const handleDownload = (): void => {
    void window.api.updater.download().catch((error) => {
      toast.error(
        t(
          'auto.components.settings.GeneralUpdateSettingsSection.02dc082e70',
          'Could not start the update download.'
        ),
        { description: String((error as Error)?.message ?? error) }
      )
    })
  }

  const model = getUpdateStatusRowModel(updateStatus, {
    showManualRestart,
    retainedVersion: nextRetainedVersion,
    canSkipDelay: teamDelayDays === undefined,
    updatesDisabledByTeam,
    now
  })

  return (
    <SettingsGroup
      key="updates"
      title={t('settings.general.about.title', 'Knotport Updates')}
      action={
        // The header sits 4px in; this lines a ghost action's text up with the rows' 20px right edge.
        headerAction ? <div className="pe-2">{headerAction}</div> : undefined
      }
      onHeaderClick={(event) => {
        // Only the title reveals channels; an Option-click on the header's Star must stay a star.
        const onAction = event.target instanceof Element && event.target.closest('button')
        if (event.altKey && !onAction && !publicDesktop) {
          setChannelSwitcherRevealed((revealed) => !revealed)
        }
      }}
    >
      <SearchableSetting
        title={t(
          'auto.components.settings.GeneralUpdateSettingsSection.6d27bd46e3',
          'Check for updates'
        )}
        description={t(
          'auto.components.settings.GeneralUpdateSettingsSection.ceb579abaf',
          'Check for app updates and install a newer Knotport version.'
        )}
        keywords={['about', 'update', 'version', 'release notes', 'download']}
      >
        {manualUpdates ? (
          <ManualLinuxUpdateRow appVersion={appVersion} />
        ) : (
          <UpdateStatusRow
            model={model}
            status={updateStatus}
            appVersion={appVersion}
            iconUrl={getBuiltInAppIconUrl(appIcon, isDark)}
            installsWhenLeaving={publicDesktop}
            onDownload={handleDownload}
            onRestart={() => restartToUpdate(() => window.api.updater.quitAndInstall())}
            onRestartNow={
              canRestartForUpdateNow()
                ? () => restartToUpdate(() => restartForUpdateNow(updateStatus))
                : undefined
            }
          />
        )}
      </SearchableSetting>
      {!remoteWeb && supportsBackgroundChecks ? (
        <AutomaticUpdatesSetting
          checkOnly={publicDesktop && installsInBackground === false}
          installsInBackground={installsInBackground}
          appVersion={appVersion}
        />
      ) : null}
      {showUpdateDelay ? <UpdateDelaySetting /> : null}
      {!publicDesktop && channelSwitcherRevealed ? <ReleaseChannelSection /> : null}
      <GeneralRemoteServerUpdates />
      <ThirdPartyCreditsRow />
    </SettingsGroup>
  )
}

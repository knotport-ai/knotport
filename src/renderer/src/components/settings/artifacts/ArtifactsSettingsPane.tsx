import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsConditional } from '../section-layout/SettingsConditional'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SwapLabel } from '@/components/ui/swap-label'
import { useKnotportProfileAuthStatusRefresh } from '@/components/knotport-profiles/use-knotport-profile-auth-status-refresh'
import { useAppStore } from '@/store/index'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import {
  KnotportSignInButton,
  KnotportSignInWaitNotice
} from '../../knotport-profiles/KnotportSignInProgress'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useServerSettingValue,
  useSettingsHostLabel,
  type HostSettingsReply
} from '../host-scope/use-host-setting'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { NetworkSkillSharingSection } from './NetworkSkillSharingSection'
import { SettingsNavigationRow } from '../form-controls/SettingsNavigationRow'

type HowToStep = { key: string; title: string; description: string }

function readArtifactSharing(
  settings: HostSettingsReply & { artifactSharingBlockedByTeam?: boolean }
): { enabled: boolean; blockedByTeam?: boolean } | undefined {
  if (typeof settings.artifactSharingEnabled !== 'boolean') {
    return undefined
  }
  return {
    enabled: settings.artifactSharingEnabled,
    blockedByTeam: settings.artifactSharingBlockedByTeam
  }
}

export function ArtifactsSettingsPane({
  hostScope,
  settings,
  updateSettings
}: {
  hostScope: SettingsHostScope
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const openArtifactsPage = useAppStore((state) => state.openArtifactsPage)
  const authStatus = useAppStore((state) => state.knotportProfileAuthStatus)
  // A remote browser cannot change the host's sharing; the desktop host can.
  const isWebClient = !isLocalDesktopHost()
  const localTeamBlocked = useKnotportTeamFeatureBlocked(
    KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.artifactSharing
  )
  // Until the account status arrives there is nothing to offer, or a signed-in person would see the row leave.
  const offersSignIn = authStatus !== null && authStatus.state !== 'connected' && !localTeamBlocked
  const environmentId = runtimeTargetEnvironmentId(hostScope.target)
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const { setting, update } = useServerSettingValue({
    environmentId: hostScope.available ? environmentId : null,
    read: readArtifactSharing,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t)
  })
  const sharing = environmentId
    ? setting.state === 'ready'
      ? setting.value
      : undefined
    : { enabled: settings.artifactSharingEnabled === true, blockedByTeam: localTeamBlocked }
  const teamBlocked = sharing?.blockedByTeam === true
  const sharingEnabled = !teamBlocked && sharing?.enabled === true
  const canChangeSharing = !isWebClient && hostScope.available && sharing?.blockedByTeam === false
  const showEnableInstructions = !sharingEnabled && (canChangeSharing || isWebClient)

  useKnotportProfileAuthStatusRefresh()

  function publishingDescription(): string {
    if (teamBlocked) {
      return t('settings.artifacts.teamDisabled', 'Artifact sharing is turned off by your team.')
    }
    if (isWebClient) {
      return t(
        'auto.components.settings.artifacts.allowPublishingWebDescription',
        'Desktop only. Open Settings → Network on the host device to change this setting.'
      )
    }
    if (!hostScope.available || setting.state === 'error') {
      return t(
        'settings.artifacts.hostReadFailed',
        'Couldn’t load artifact publishing settings from {{host}}.',
        { host: hostLabel }
      )
    }
    if (setting.state === 'unsupported') {
      return t(
        'settings.artifacts.hostUnsupported',
        'Artifact publishing is unavailable on {{host}}.',
        { host: hostLabel }
      )
    }
    if (environmentId && sharing && sharing.blockedByTeam === undefined) {
      return getHostSettingUnsupportedNote(hostLabel, t)
    }
    return t(
      'auto.components.settings.artifacts.allowPublishingDescription',
      'Publish HTML and Markdown files as links anyone with the URL can open. Existing links remain until you delete them from Network.'
    )
  }

  const howToSteps: HowToStep[] = [
    {
      key: 'enable',
      title: t('auto.components.settings.artifacts.enableStepTitle', 'Enable artifact sharing'),
      description: isWebClient
        ? t(
            'auto.components.settings.artifacts.enableStepWebDescription',
            'Open Settings → Network in the Knotport desktop app on the host device and enable publishing.'
          )
        : t(
            'auto.components.settings.artifacts.enableStepDescription',
            'Turn on “Allow publishing public artifact links” above.'
          )
    },
    {
      key: 'share',
      title: t('auto.components.settings.artifacts.shareStepTitle', 'Choose a file to share'),
      description: t(
        'auto.components.settings.artifacts.shareStepDescription',
        'Open an HTML or Markdown file and select Share as artifact, or ask an agent to share it.'
      )
    },
    {
      key: 'link',
      title: t('auto.components.settings.artifacts.linkStepTitle', 'Copy the public link'),
      description: t(
        'auto.components.settings.artifacts.linkStepDescription',
        'After publishing, copy the link and send it to your team.'
      )
    },
    {
      key: 'manage',
      title: t('auto.components.settings.artifacts.manageStepTitle', 'Manage it in Knotport'),
      description: t(
        'auto.components.settings.artifacts.manageStepDescription',
        'Open Network from the sidebar to preview or remove links.'
      )
    }
  ]

  return (
    <div className="space-y-3">
      <SettingsGroup>
        <SettingsSwitchRow
          label={t(
            'auto.components.settings.artifacts.allowPublishing',
            'Allow publishing public artifact links'
          )}
          description={publishingDescription()}
          checked={sharingEnabled}
          disabled={!canChangeSharing}
          onChange={() => {
            if (canChangeSharing) {
              const enabled = !sharingEnabled
              const patch = { artifactSharingEnabled: enabled }
              void (environmentId
                ? update(patch, { enabled, blockedByTeam: false })
                : updateSettings(patch))
            }
          }}
        />
        <SettingsSwitchRow
          label={t('auto.components.settings.artifacts.09f41ce46c', 'Show Network button')}
          description={t(
            'auto.components.settings.artifacts.showButtonDescription',
            'Show the Network shortcut in the sidebar.'
          )}
          setting="showArtifactsButton"
          checked={settings.showArtifactsButton === true}
          onChange={() =>
            void updateSettings({ showArtifactsButton: !settings.showArtifactsButton })
          }
        />
        <SettingsConditional open={offersSignIn}>
          <section data-settings-row="" className="flex flex-wrap items-center gap-4 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="text-sm font-medium">
                {t('auto.components.settings.artifacts.signInTitle', 'Sign in to share artifacts')}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'auto.components.settings.artifacts.signInDescription',
                  'Use your Knotport account to upload artifacts and manage their public links.'
                )}
              </p>
            </div>
            <KnotportSignInButton size="sm" disabled={authStatus?.configured !== true}>
              {authStatus?.state === 'reconnect-required'
                ? t('auto.components.settings.artifacts.signInAgain', 'Sign in again')
                : t('auto.components.settings.artifacts.signIn', 'Sign in to Knotport')}
            </KnotportSignInButton>
            <KnotportSignInWaitNotice className="basis-full" />
          </section>
        </SettingsConditional>
      </SettingsGroup>
      <NetworkSkillSharingSection
        settings={settings}
        updateSettings={updateSettings}
        isWebClient={isWebClient}
      />
      <SettingsGroup
        title={t('auto.components.settings.artifacts.howToTitle', 'How to use Network')}
        description={
          teamBlocked ? undefined : (
            <SwapLabel
              active={sharingEnabled ? 'on' : showEnableInstructions ? 'off' : 'unknown'}
              options={{
                on: t(
                  'auto.components.settings.artifacts.howToDescription',
                  'Publish HTML or Markdown files as public links, then share them with your team.'
                ),
                off: t(
                  'auto.components.settings.artifacts.howToDescriptionDisabled',
                  'Enable artifact sharing above to publish HTML or Markdown files as public links.'
                ),
                unknown: null
              }}
            />
          )
        }
      >
        <SettingsConditional open={!teamBlocked}>
          <ol className="pt-3">
            {howToSteps.map((step, index) => (
              <li key={step.key}>
                {/* The first step goes away once it is done, and the rest slide up into its place. */}
                <SettingsConditional open={step.key !== 'enable' || showEnableInstructions}>
                  <div className="flex items-start gap-3 pb-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-settings-control text-[11px] font-semibold text-muted-foreground">
                      {showEnableInstructions ? index + 1 : index}
                    </span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-sm font-medium">{step.title}</p>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {step.description}
                      </p>
                    </div>
                  </div>
                </SettingsConditional>
              </li>
            ))}
          </ol>
        </SettingsConditional>

        <SettingsNavigationRow
          icon={<KnotportNetworkIcon className="size-4" />}
          title={t('auto.components.settings.artifacts.7b2b114099', 'Open Network')}
          description={t(
            'auto.components.settings.artifacts.openArtifactsDescriptionV2',
            'Preview, copy, and manage links shared through your account.'
          )}
          onClick={openArtifactsPage}
        />
      </SettingsGroup>
    </div>
  )
}

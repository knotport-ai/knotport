import {
  AzureDevOpsIntegrationCard,
  GiteaIntegrationCard
} from '../../integrations/source-control/token-source-control-integration-cards'
import { BitbucketIntegrationCard } from '../../integrations/source-control/bitbucket-integration-card'
import { GitLabIntegrationCard } from '../../integrations/source-control/cli-source-control-integration-cards'
import {
  GitHubCliEmbeddedDetails,
  GitHubCliNote,
  GitHubCliStatusProvider
} from '../../integrations/source-control/github-cli-embedded-details'
import { LinearTaskProviderEmbeddedDetails } from '../../integrations/task-trackers/linear-embedded-details'
import { IntegrationCardPresentationProvider } from '../../integrations/presentation/integration-card-presentation'
import { useIntegrationProviderStatusRefresh } from '../../../runtime/hosts/observations/use-integration-provider-status-refresh'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { AdvancedBridgesSection } from './AdvancedBridgesSection'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import { ConnectionsOverview } from './ConnectionsOverview'
import { useTranslate } from '@/i18n/use-translate'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'

// Keep provider controls and search anchors in place. The group supplies the only row divider.
function ProviderRow({
  id,
  children
}: {
  id?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div id={id} data-settings-row="" className="scroll-mt-6 [&_.border-t]:border-t-0">
      {children}
    </div>
  )
}

export function IntegrationsPane({
  hostScope
}: {
  /** The host the Settings Host menu names; the cards that follow it read and change that host. */
  hostScope: SettingsHostScope
}): React.JSX.Element {
  const t = useTranslate()
  useIntegrationProviderStatusRefresh()

  return (
    <IntegrationCardPresentationProvider value="hub">
      <div className="space-y-7">
        <GitHubCliStatusProvider>
          <ConnectionsOverview
            hostScope={hostScope}
            connectorDetails={{
              github: <GitHubCliEmbeddedDetails />,
              linear: <LinearTaskProviderEmbeddedDetails hostScope={hostScope} />
            }}
            connectorNotes={{ github: <GitHubCliNote /> }}
          />
        </GitHubCliStatusProvider>

        <SettingsGroup
          openList
          title={t('settings.integrations.moreGitHostsTitle', 'More Git hosts')}
          description={t(
            'settings.integrations.moreGitHostsDescription',
            'Connect Git hosts to track reviews, checks and merge requests.'
          )}
        >
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.gitlab}>
            <GitLabIntegrationCard />
          </ProviderRow>
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.bitbucket}>
            <BitbucketIntegrationCard />
          </ProviderRow>
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.azuredevops}>
            <AzureDevOpsIntegrationCard />
          </ProviderRow>
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.gitea}>
            <GiteaIntegrationCard />
          </ProviderRow>
        </SettingsGroup>

        <AdvancedBridgesSection hostScope={hostScope} />
      </div>
    </IntegrationCardPresentationProvider>
  )
}

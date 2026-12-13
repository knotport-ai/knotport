import {
  AzureDevOpsIntegrationCard,
  GiteaIntegrationCard
} from '../../integrations/source-control/token-source-control-integration-cards'
import { BitbucketIntegrationCard } from '../../integrations/source-control/bitbucket-integration-card'
import { GitLabIntegrationCard } from '../../integrations/source-control/cli-source-control-integration-cards'
import { GitHubCliEmbeddedDetails } from '../../integrations/source-control/github-cli-embedded-details'
import { LinearTaskProviderEmbeddedDetails } from '../../integrations/task-trackers/linear-embedded-details'
import { IntegrationCardPresentationProvider } from '../../integrations/presentation/integration-card-presentation'
import { useIntegrationProviderStatusRefresh } from '../../../runtime/hosts/observations/use-integration-provider-status-refresh'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { AdvancedBridgesSection } from './AdvancedBridgesSection'
import { INTEGRATION_SETTING_TARGET_IDS } from './integrations-search'
import { UnifiedContextConnectorsSection } from './UnifiedContextConnectorsSection'
import { useTranslate } from '@/i18n/use-translate'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'

// Flat presentation turns each provider into one row: -mx-4 cancels its inset, and inner rules are dropped so only rows divide.
function ProviderRow({
  id,
  children
}: {
  id?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div id={id} data-settings-row="" className="scroll-mt-6 [&_.border-t]:border-t-0 [&>*]:-mx-4">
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
    <IntegrationCardPresentationProvider value="setup-guide">
      <div className="space-y-3">
        <UnifiedContextConnectorsSection
          hostScope={hostScope}
          connectorDetails={{
            github: <GitHubCliEmbeddedDetails />,
            linear: <LinearTaskProviderEmbeddedDetails hostScope={hostScope} />
          }}
        />

        <SettingsGroup
          title={t('settings.integrations.moreGitHostsTitle', 'More Git hosts')}
          description={t(
            'settings.integrations.moreGitHostsDescription',
            'Connect additional Git hosts for pull requests, merge requests, checks, and review status.'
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

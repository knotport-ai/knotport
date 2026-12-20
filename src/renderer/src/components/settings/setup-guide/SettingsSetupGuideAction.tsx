import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { FeatureWallSetupStepId } from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import { SetupGuideNewGroupButton } from '../../setup-guide/steps/SetupGuideNewGroupButton'
import { AGENT_DEFAULT_SECTION_ID } from '../agents/launch/default-agent-search'
import type { SettingsNavigationTarget } from '../navigation/settings-navigation-types'

const targets = {
  'permissions-appearance': { pane: 'appearance', repoId: null },
  'default-agent': { pane: 'agents', repoId: null, sectionId: AGENT_DEFAULT_SECTION_ID },
  'profile-people': {
    pane: 'knotport-account',
    repoId: null,
    sectionId: 'knotport-account-profile-card'
  },
  'connectors-permissions': { pane: 'integrations', repoId: null },
  'bots-items': { pane: 'bots', repoId: null }
} satisfies Partial<Record<FeatureWallSetupStepId, SettingsNavigationTarget>>

export function SettingsSetupGuideAction({
  stepId
}: {
  stepId: FeatureWallSetupStepId
}): React.JSX.Element {
  const t = useTranslate()
  if (stepId === 'groups-delegation') {
    return <SetupGuideNewGroupButton compact />
  }

  const labels: Record<Exclude<FeatureWallSetupStepId, 'groups-delegation'>, string> = {
    'permissions-appearance': t('quickTips.settingsList.openAppearance', 'Open Appearance'),
    'default-agent': t('quickTips.settingsList.openAgents', 'Open Agents'),
    'profile-people': t('quickTips.profilePeople.openSettings', 'Open Profile Card settings'),
    'connectors-permissions': t(
      'quickTips.connectors.openIntegrations',
      'Open Integrations settings'
    ),
    'bots-items': t('quickTips.botsItems.openBotSettings', 'Open Bot settings'),
    'ucp-network': t('quickTips.ucp.openNetworkButton', 'Open Network')
  }
  const activate = (): void => {
    const { openSettingsTarget, openSettingsPage, openArtifactsPage } = useAppStore.getState()
    if (stepId === 'ucp-network') {
      openArtifactsPage()
      return
    }
    openSettingsTarget(targets[stepId])
    openSettingsPage()
  }

  return (
    <Button
      type="button"
      size="toolbar"
      variant="outline"
      className="max-w-full whitespace-normal"
      onClick={activate}
    >
      {labels[stepId]}
    </Button>
  )
}

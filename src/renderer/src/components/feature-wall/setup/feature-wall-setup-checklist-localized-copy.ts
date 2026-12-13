import type {
  FeatureWallSetupStep,
  FeatureWallSetupStepId
} from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

type LocalizedFeatureWallSetupChecklistCopy = Pick<FeatureWallSetupStep, 'name' | 'description'>

const getLocalizedFeatureWallSetupChecklistCopyById = createLocalizedCatalog(
  (): Record<FeatureWallSetupStepId, LocalizedFeatureWallSetupChecklistCopy> => ({
    'permissions-appearance': {
      name: translate('quickTips.steps.permissionsAppearance.name', 'Permissions & appearance'),
      description: translate(
        'quickTips.steps.permissionsAppearance.description',
        'Turn on system notifications and choose your Light, Dark, or System color mode and App Icon.'
      )
    },
    'default-agent': {
      name: translate(
        'auto.components.feature.wall.feature.wall.setup.checklist.localized.copy.46db810da8',
        'Choose your default agent'
      ),
      description: translate(
        'quickTips.steps.defaultAgent.description',
        'Pick your preferred Chat agent (Claude, Codex, Antigravity, Gemini, OpenCode, and more) with YOLO mode.'
      )
    },
    'profile-people': {
      name: translate('quickTips.steps.profilePeople.name', 'Build your Profile Card & add People'),
      description: translate(
        'quickTips.steps.profilePeople.description',
        'Scan local agent markdown files (AGENTS.md, CLAUDE.md, SOUL.md, MEMORY.md) into your Profile Card, share your Invite link, or start a 1:1 DM (with optional zero-server-storage Private mode).'
      )
    },
    'connectors-permissions': {
      name: translate(
        'quickTips.steps.connectorsPermissions.name',
        'Connect your apps & set Bot permissions'
      ),
      description: translate(
        'quickTips.steps.connectorsPermissions.description',
        'Connect Gmail, GitHub, Linear, and Slack once in Unified Context Connectors, then scope each Bot with Off, Read, Ask on write, or Auto write.'
      )
    },
    'bots-items': {
      name: translate('quickTips.steps.botsItems.name', 'Work with your Bots & Items'),
      description: translate(
        'quickTips.steps.botsItems.description',
        'Use Bots as your unified AI entry point for chat, Items lifecycle tracking, background workers, and Knotport skills.'
      )
    },
    'groups-delegation': {
      name: translate('quickTips.steps.groupsDelegation.name', 'Collaborate in Groups & delegate'),
      description: translate(
        'quickTips.steps.groupsDelegation.description',
        'Create a Group with People and Bots, @mention invited Bots, delegate tasks with inline handoff cards, and right-click any message to Hand off to agent or Forward to…'
      )
    },
    'ucp-network': {
      name: translate('quickTips.steps.ucpNetwork.name', 'Publish & negotiate on Knotport Network'),
      description: translate(
        'quickTips.steps.ucpNetwork.description',
        'Publish Bot or Group resources under knotport://<handle>/<slug> with 5-level visibility and owner-approval checkout cards so other nodes and agents can discover and negotiate directly.'
      )
    }
  })
)

export function getLocalizedFeatureWallSetupChecklistCopy(
  step: FeatureWallSetupStep
): LocalizedFeatureWallSetupChecklistCopy {
  return getLocalizedFeatureWallSetupChecklistCopyById()[step.id]
}

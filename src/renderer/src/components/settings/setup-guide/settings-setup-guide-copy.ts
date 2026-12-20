import type { Translate } from '@/i18n/use-translate'
import type { FeatureWallSetupStepId } from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'

export function getSettingsSetupGuideCopy(
  t: Translate,
  stepId: FeatureWallSetupStepId
): { summary: string; tips: string[] } {
  switch (stepId) {
    case 'permissions-appearance':
      return {
        summary: t(
          'quickTips.settingsList.permissionsAppearance.summary',
          'Choose a color mode and app icon, and turn on system notifications.'
        ),
        tips: [
          t(
            'quickTips.settingsList.permissionsAppearance.theme',
            'Choose Light, Dark, or System in Appearance.'
          ),
          t(
            'quickTips.settingsList.permissionsAppearance.icon',
            'Pick the app icon you want to see in the Dock.'
          ),
          t(
            'quickTips.settingsList.permissionsAppearance.notifications',
            'Allow system notifications for Knotport.'
          )
        ]
      }
    case 'default-agent':
      return {
        summary: t(
          'quickTips.settingsList.defaultAgent.summary',
          'Pick which agent starts new chats.'
        ),
        tips: [
          t('quickTips.settingsList.defaultAgent.agent', 'Choose your preferred Chat agent.'),
          t(
            'quickTips.settingsList.defaultAgent.permissions',
            'Review whether the agent can operate without asking for approval.'
          )
        ]
      }
    case 'profile-people':
      return {
        summary: t(
          'quickTips.settingsList.profilePeople.summary',
          'Set up what people see on your Profile Card and invite them to chat.'
        ),
        tips: [
          t(
            'quickTips.settingsList.profilePeople.card',
            'Build your Profile Card from your local agent files.'
          ),
          t(
            'quickTips.settingsList.profilePeople.invite',
            'Share your invite link or start a one-to-one conversation.'
          )
        ]
      }
    case 'connectors-permissions':
      return {
        summary: t(
          'quickTips.settingsList.connectorsPermissions.summary',
          'Connect tools like Gmail, GitHub, Linear, or Slack and scope Bot access.'
        ),
        tips: [
          t(
            'quickTips.settingsList.connectorsPermissions.connect',
            'Connect your tools under Integrations.'
          ),
          t(
            'quickTips.settingsList.connectorsPermissions.access',
            'Choose Off, Read, Ask on write, or Auto write for each Bot.'
          )
        ]
      }
    case 'bots-items':
      return {
        summary: t(
          'quickTips.settingsList.botsItems.summary',
          'Chat with Bots, track Items, and delegate tasks in the background.'
        ),
        tips: [
          t('quickTips.settingsList.botsItems.chat', 'Open a Bot to start a conversation.'),
          t(
            'quickTips.settingsList.botsItems.track',
            'Use its Items to track work and delegate background tasks.'
          )
        ]
      }
    case 'groups-delegation':
      return {
        summary: t(
          'quickTips.settingsList.groupsDelegation.summary',
          'Bring People and Bots into a shared conversation.'
        ),
        tips: [
          t('quickTips.settingsList.groupsDelegation.invite', 'Invite People and Bots to a Group.'),
          t(
            'quickTips.settingsList.groupsDelegation.mention',
            'Type @ to mention an invited Bot and delegate with a handoff card.'
          ),
          t(
            'quickTips.settingsList.groupsDelegation.handoff',
            'Right-click a message to hand it off or forward it.'
          )
        ]
      }
    case 'ucp-network':
      return {
        summary: t(
          'quickTips.settingsList.ucpNetwork.summary',
          'Publish Bot or Group resources and control who can find them.'
        ),
        tips: [
          t(
            'quickTips.settingsList.ucpNetwork.resource',
            'Choose a Bot or Group resource to publish.'
          ),
          t(
            'quickTips.settingsList.ucpNetwork.visibility',
            'Set its visibility and review incoming requests on Knotport Network.'
          )
        ]
      }
  }
}

import { translateSearchKeyword } from '../search/settings-search-keywords'
import { Bot as BotIcon } from '@/components/icons/motion-line-icons'
import { translate } from '@/i18n/i18n'
import type { SettingsNavSection } from '@/components/settings/navigation/settings-navigation-types'
import { botAgentLabel } from '@/components/bots/bot-presentation'
import { ACCOUNT_CONNECTORS } from '@/components/bots/bot-connectors'
import {
  BOTS_SETTINGS_SECTION_ID,
  botSettingsSectionId
} from '@/components/settings/bots/bot-settings-section-ids'
import {
  showsDesktopOnlySettings,
  type SettingsNavigationBuildOptions
} from './settings-navigation-build-options'
import { BOT_CODE_WORK_NAME } from '../../../../../shared/bots/bot-code-work'
import { getWorkspaceCleanupSettingsSearchParts } from '../workspace-cleanup/workspace-cleanup-settings-search'

// Bots live on this computer; a web client has none of its own.

/** The Bots page, under Set Up. */
export function buildBotsPageSettingsSections(
  options: SettingsNavigationBuildOptions
): SettingsNavSection[] {
  // Shown with bots off too: it holds the switch that turns them back on.
  if (!showsDesktopOnlySettings(options)) {
    return []
  }
  return [
    {
      id: BOTS_SETTINGS_SECTION_ID,
      title: translate('settings.bots.title', 'Bots'),
      description: translate(
        'settings.bots.description',
        'Manage your bots, their tools and connected apps.'
      ),
      icon: BotIcon,
      searchEntries: [
        {
          title: translate('settings.bots.title', 'Bots'),
          keywords: [translate('settings.bots.appConnections.title', 'App connections')]
        },
        {
          title: translate(
            'settings.bots.autoSwitchProviderOnLimit',
            'Auto-switch provider on usage limit'
          ),
          description: translate(
            'settings.bots.autoSwitchProviderOnLimitDescription',
            'Switch to another installed, signed-in provider at the usage limit.'
          ),
          keywords: [
            ...translateSearchKeyword('settings.search.keywordUsageLimit', 'usage limit'),
            ...translateSearchKeyword('settings.search.keywordProvider', 'provider'),
            ...translateSearchKeyword('settings.search.keywordFailover', 'failover'),
            ...translateSearchKeyword('settings.search.keywordQuota', 'quota'),
            ...translateSearchKeyword('settings.search.keywordSwitch', 'switch')
          ]
        },
        {
          title: translate('settings.bots.useWorkers', BOT_CODE_WORK_NAME),
          description: translate(
            'settings.bots.useWorkersDescription',
            'Bots hand longer work, such as code, web checks and research, to a separate agent, so you can keep talking to them. Each bot can change this.'
          ),
          keywords: [...translateSearchKeyword('settings.search.keywordWorkers', 'workers')]
        },
        {
          title: translate('settings.bots.autoArchive.title', 'Archive inactive chats'),
          description: translate(
            'settings.bots.autoArchive.description',
            'Move side chats that stay quiet to History › Archived. Pinned, unread and busy chats stay, and any new message brings a chat back.'
          ),
          keywords: [
            ...translateSearchKeyword('settings.search.keywordArchive', 'archive'),
            ...translateSearchKeyword('settings.search.keywordHistory', 'history')
          ]
        },
        getWorkspaceCleanupSettingsSearchParts().botWorkspaces
      ],
      group: 'setup'
    }
  ]
}

/** One page per bot in the Bots group, as each project gets one. */
export function buildBotSettingsSections(
  options: SettingsNavigationBuildOptions
): SettingsNavSection[] {
  const { botsEnabled, bots } = options
  if (!showsDesktopOnlySettings(options) || !botsEnabled) {
    return []
  }
  return bots.map((bot) => ({
    id: botSettingsSectionId(bot.id),
    title: bot.name,
    description: botAgentLabel(bot.agent),
    icon: BotIcon,
    searchEntries: [
      {
        title: bot.name,
        keywords: [
          translate('settings.bots.soul', 'Soul'),
          translate('settings.bots.memory', 'Memory'),
          translate('settings.bots.permissions', 'Permissions'),
          translate('settings.bots.notifications', 'Notifications'),
          translate('settings.bots.connectors', 'Connectors'),
          // Not Webhooks: only the bot's host knows whether it offers them, and asking means a host read.
          ...ACCOUNT_CONNECTORS.filter((connector) => connector.available).map(
            (connector) => connector.label
          ),
          translate('settings.bots.whoCanAsk', 'Who can ask {{bot}}', { bot: bot.name })
        ]
      }
    ],
    group: 'bots',
    bot
  }))
}

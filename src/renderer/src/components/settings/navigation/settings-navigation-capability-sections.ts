import { searchKeywordTranslator } from '../search/settings-search-keywords'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { getAccountsPaneSearchEntries } from '@/components/settings/accounts/accounts-search'
import { getAgentsPaneSearchEntries } from '@/components/settings/agents/agents-search'
import { getComputerUsePaneSearchEntries } from '@/components/settings/computer-use/computer-use-search'
import { getGeneralPaneSearchEntries } from '@/components/settings/general/general-search'
import { getIntegrationsPaneSearchEntries } from '@/components/settings/integrations/integrations-search'
import { getLinearAgentSkillPaneSearchEntries } from '@/components/settings/skills/linear/linear-agent-skill-search'
import { getMcpServersPaneSearchEntries } from '@/components/settings/mcp-servers/mcp-servers-search'
import { getKnotportAccountSettingsSearchEntries } from '@/components/settings/accounts/knotport/knotport-account-settings-search'
import { KnotportLogoSettingsIcon } from '@/components/settings/page/knotport-logo-settings-icon'
import { getOrchestrationPaneSearchEntries } from '@/components/settings/orchestration/orchestration-search'
import { getVoicePaneSearchEntries } from '@/components/settings/voice/voice-pane-search'
import { getWorkspaceCleanupSettingsSearchEntries } from '@/components/settings/workspace-cleanup/workspace-cleanup-settings-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsNavSection } from '@/components/settings/navigation/settings-navigation-types'
import {
  Blocks,
  Bot,
  BrushCleaning,
  CircleUserRound,
  Mic,
  MousePointerClick,
  Network,
  Plug,
  SlidersHorizontal,
  UserCog
} from 'lucide-react'
import {
  showsDesktopOnlySettings,
  type SettingsNavigationBuildOptions
} from './settings-navigation-build-options'

export function buildCapabilitySettingsSections(
  options: SettingsNavigationBuildOptions,
  t: Translate = translate
): SettingsNavSection[] {
  const translateSearchKeyword = searchKeywordTranslator(t)
  const { isLocalWindowsHost, isLinearConnected, mcpServersAvailable = false } = options
  const showDesktopOnlySettings = showsDesktopOnlySettings(options)
  return [
    {
      id: 'agents',
      title: t('auto.hooks.useSettingsNavigationMetadata.b49abbd2f7', 'Agents'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.4121f7a0a2',
        'Manage AI agents, set a default, and customize commands.'
      ),
      icon: Bot,
      searchEntries: getAgentsPaneSearchEntries({
        includeAgentAwake: showDesktopOnlySettings,
        includeAgentRuntime: isLocalWindowsHost,
        includeAgentWorkspaceTrust: showDesktopOnlySettings,
        includeDeleteAgentHistory: showDesktopOnlySettings,
        includeCodexTerminalServerIsolation: showDesktopOnlySettings
      }),
      group: 'capabilities'
    },
    ...(mcpServersAvailable
      ? [
          {
            id: 'mcp-servers',
            title: t('settings.mcpServers.title', 'MCP servers'),
            description: t(
              'settings.mcpServers.description',
              'Choose which servers agents can use in new sessions.'
            ),
            icon: Plug,
            searchEntries: getMcpServersPaneSearchEntries(t),
            group: 'capabilities' as const
          }
        ]
      : []),
    {
      id: 'accounts',
      title: t('auto.hooks.useSettingsNavigationMetadata.f70ac54d38', 'AI Provider'),
      description: t(
        'settings.navigation.accounts.description',
        'Optional account switching and usage setup for Claude, Codex, Gemini, Antigravity, OpenCode Go, MiniMax, and Grok.'
      ),
      icon: UserCog,
      keywords: [
        ...translateSearchKeyword(
          'settings.navigation.accounts.providerKeyword',
          'AI Provider Accounts'
        ),
        ...translateSearchKeyword('settings.navigation.accounts.keyword', 'accounts')
      ],
      searchEntries: getAccountsPaneSearchEntries(),
      group: 'capabilities',
      badge: t('auto.hooks.useSettingsNavigationMetadata.7c79d3b7bf', 'Optional')
    },
    {
      id: 'orchestration',
      title: t('auto.hooks.useSettingsNavigationMetadata.58a868e8e4', 'Orchestration'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.cd50cec5d7',
        'Coordinate multiple coding agents through Knotport.'
      ),
      icon: Network,
      searchEntries: getOrchestrationPaneSearchEntries({
        includeLocalRuntimeSettings: showDesktopOnlySettings
      }),
      group: 'capabilities'
    },
    // Expose only with connected Linear; its skill needs linked provider capability.
    ...(isLinearConnected
      ? [
          {
            id: 'linear',
            title: t('auto.hooks.useSettingsNavigationMetadata.linearTitle', 'Linear'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.linearDescription',
              'How Linear works in Knotport, setup checklist, agent skill, and example prompts.'
            ),
            icon: LinearIcon,
            searchEntries: getLinearAgentSkillPaneSearchEntries(),
            group: 'capabilities'
          }
        ]
      : []),
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'computer-use',
            title: t('auto.hooks.useSettingsNavigationMetadata.b35e92364b', 'Computer Use'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.0059bd17f3',
              'Enable agents to control any app on your computer.'
            ),
            icon: MousePointerClick,
            searchEntries: getComputerUsePaneSearchEntries(),
            group: 'capabilities'
          },
          {
            id: 'voice',
            title: t('auto.hooks.useSettingsNavigationMetadata.6a50cdcd7c', 'Voice'),
            description: t(
              'components.settings.voice.pageDescription',
              'Set up dictation and choose your microphone.'
            ),
            icon: Mic,
            searchEntries: getVoicePaneSearchEntries(),
            group: 'capabilities'
          }
        ]
      : [])
  ]
}

export function buildSetupSettingsSections(
  options: SettingsNavigationBuildOptions,
  t: Translate = translate
): SettingsNavSection[] {
  const { isLocalWindowsHost } = options
  const showDesktopOnlySettings = showsDesktopOnlySettings(options)
  return [
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'knotport-account',
            title: t('auto.components.settings.knotportAccount.title', 'Knotport Account'),
            description: t(
              'settings.knotportAccount.descriptionDesktop',
              'Manage your profile, sign-in options and devices.'
            ),
            icon: CircleUserRound,
            searchEntries: getKnotportAccountSettingsSearchEntries(),
            group: 'setup'
          }
        ]
      : []),
    {
      id: 'setup-guide',
      title: t('quickTips.settingsNav.label', 'Quick tips'),
      description: t(
        'quickTips.modal.subtitle',
        'Step-by-step guide to getting the most out of Knotport.'
      ),
      icon: KnotportLogoSettingsIcon,
      searchEntries: [
        {
          title: t('quickTips.settingsNav.label', 'Quick tips'),
          description: t(
            'quickTips.settingsNav.searchDescription',
            'Open the Quick tips step-by-step guide for Knotport essentials and workflows.'
          ),
          keywords: [
            t('auto.hooks.useSettingsNavigationMetadata.ea0b1bc7b8', 'setup guide'),
            t('auto.hooks.useSettingsNavigationMetadata.0505d0df29', 'get started with Knotport'),
            t('auto.hooks.useSettingsNavigationMetadata.724c440e72', 'getting started')
          ]
        }
      ],
      group: 'setup'
    },
    {
      id: 'general',
      title: t('auto.hooks.useSettingsNavigationMetadata.13241992bd', 'General'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.2cd4ea75da',
        'Workspace defaults, app setup, and maintenance.'
      ),
      icon: SlidersHorizontal,
      searchEntries: getGeneralPaneSearchEntries({ includeProjectRuntime: isLocalWindowsHost }),
      group: 'setup'
    },
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'workspace-cleanup',
            title: t('components.settings.workspaceCleanup.title', 'Workspace Cleanup'),
            description: t(
              'components.settings.workspaceCleanup.description',
              'Knotport checks for unsaved work before removing workspaces.'
            ),
            icon: BrushCleaning,
            searchEntries: getWorkspaceCleanupSettingsSearchEntries(),
            group: 'setup'
          }
        ]
      : []),
    {
      id: 'integrations',
      title: t('auto.hooks.useSettingsNavigationMetadata.2b043783ef', 'Integrations'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.33a5e1d597',
        'Connect apps, Git hosts, and bridges for your profile and bots.'
      ),
      icon: Blocks,
      searchEntries: getIntegrationsPaneSearchEntries(),
      group: 'setup'
    }
  ]
}

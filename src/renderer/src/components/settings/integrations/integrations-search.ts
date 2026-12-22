import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import type { SettingsSearchEntry } from '../search/settings-search'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'

function kw(entries: readonly [key: string, fallback: string][]): string[] {
  return entries.flatMap(([key, fallback]) => translateSearchKeyword(key, fallback))
}

const INTEGRATION_KW: [string, string] = [
  'auto.components.settings.integrations.search.c450244ad7',
  'integration'
]
const PULL_REQUEST_KW: [string, string] = [
  'auto.components.settings.integrations.search.8c568d761c',
  'pull request'
]
const API_TOKEN_KW: [string, string] = [
  'auto.components.settings.integrations.search.2ec2bd328c',
  'api token'
]
const CONNECT_KW: [string, string] = [
  'auto.components.settings.integrations.search.3c3d3d8ffa',
  'connect'
]
const DISCONNECT_KW: [string, string] = [
  'auto.components.settings.integrations.search.a626990bd2',
  'disconnect'
]
const API_KEY_KW: [string, string] = [
  'auto.components.settings.integrations.search.faa0b5a0d9',
  'api key'
]

function buildAdvancedBridgesSearchEntries(): SettingsSearchEntry[] {
  return [
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.advancedBridges,
      title: translate('settings.integrations.advancedBridges.title', 'Advanced bridges'),
      description: translate(
        'settings.integrations.advancedBridges.description',
        'Remote MCP server and Composio API key for external AI clients and bots.'
      ),
      keywords: kw([
        ['settings.integrations.search.bridges', 'bridges'],
        ['settings.integrations.search.mcp', 'mcp'],
        ['settings.integrations.search.composio', 'composio']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.remoteMcp,
      title: translate('settings.remoteMcp.title', 'Remote MCP Server (ChatGPT / Claude)'),
      description: translate(
        'settings.remoteMcp.description',
        'Expose Knotport Network tools to external AI clients (ChatGPT, Claude) over remote MCP with OAuth 2.1.'
      ),
      keywords: kw([
        ['settings.integrations.search.mcp', 'mcp'],
        ['settings.remoteMcp.search.openaiDots', 'openai dots'],
        ['settings.remoteMcp.search.chatgpt', 'chatgpt'],
        ['settings.remoteMcp.search.claude', 'claude'],
        ['settings.remoteMcp.search.remoteMcp', 'remote mcp'],
        ['settings.remoteMcp.search.oauth', 'oauth']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.composio,
      title: translate('settings.integrations.composio.title', 'Composio API key'),
      description: translate(
        'settings.integrations.composio.description',
        'One key for bots on the active host to access apps connected at Composio.'
      ),
      keywords: kw([
        ['settings.integrations.search.composio', 'composio'],
        ['settings.integrations.search.composioKey', 'composio key'],
        API_KEY_KW,
        ['settings.integrations.search.bridges', 'bridges']
      ])
    }
  ]
}

export const getAdvancedBridgesSearchEntries = createLocalizedCatalog(
  buildAdvancedBridgesSearchEntries
)

export const getIntegrationsPaneSearchEntries = createLocalizedCatalog(
  (): SettingsSearchEntry[] => [
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.contextConnectors,
      title: translate('settings.connections.accounts.title', 'Host shared accounts'),
      description: translate(
        'settings.connections.accounts.description',
        'Signed in once on this computer, and used by the bots and agents you allow.'
      ),
      keywords: kw([
        ['settings.connections.search.connections', 'connections'],
        ['settings.connections.search.integrations', 'integrations'],
        ['settings.connections.search.accounts', 'accounts'],
        ['settings.connections.search.revoke', 'revoke'],
        ['settings.connections.search.allowlist', 'allowlist'],
        ['settings.bots.connectors', 'connectors'],
        ['settings.contextConnectors.search.context', 'context'],
        ['settings.contextConnectors.search.approvals', 'approvals']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.botIdentities,
      title: translate('settings.connections.identities.title', 'Bot identities'),
      description: translate(
        'settings.connections.identities.description',
        'Belongs to one bot. Not shared with other bots, agents or your terminal.'
      ),
      keywords: kw([
        ['settings.connections.search.identities', 'identities'],
        ['settings.connections.search.accounts', 'accounts'],
        ['settings.connections.search.bots', 'bots']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.externalAgents,
      title: translate('settings.connections.agents.title', 'External agents'),
      description: translate(
        'settings.connections.agents.description',
        'Agents outside Knotport that use this computer’s accounts through it.'
      ),
      keywords: kw([
        ['settings.connections.search.agents', 'agents'],
        ['settings.connections.search.attach', 'attach'],
        ['settings.integrations.search.mcp', 'mcp'],
        ['settings.remoteMcp.search.claude', 'claude'],
        ['settings.connections.search.codex', 'codex'],
        ['settings.connections.search.cursor', 'cursor']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.sharedMcp,
      title: translate('settings.connections.shared.title', 'Shared MCP servers'),
      description: translate(
        'settings.connections.shared.description',
        'Added here or from any bot, and on for every bot until you turn one off. A bot that others can ask starts with them off.'
      ),
      keywords: kw([
        ['settings.integrations.search.mcp', 'mcp'],
        ['settings.connections.search.share', 'share']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.discoveredMcp,
      title: translate('settings.connections.discovered.title', 'Discovered local MCP servers'),
      description: translate(
        'settings.connections.discovered.description',
        'Found in your agents’ own settings. Knotport reads these files and never changes them. Sharing one adds a copy to the shared MCP servers above, for every bot.'
      ),
      keywords: kw([
        ['settings.integrations.search.mcp', 'mcp'],
        ['settings.connections.search.agents', 'agents'],
        ['settings.connections.search.share', 'share']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.google,
      title: translate('settings.integrations.search.googleTitle', 'Google'),
      description: translate(
        'settings.integrations.search.googleDescription',
        'Connect Gmail, Calendar, and Drive for this profile.'
      ),
      keywords: kw([
        ['settings.integrations.search.google', 'google'],
        ['settings.contextConnectors.search.gmail', 'gmail'],
        ['settings.integrations.search.calendar', 'calendar'],
        ['settings.integrations.search.drive', 'drive'],
        INTEGRATION_KW
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.github,
      title: translate('settings.integrations.search.githubTitle', 'GitHub'),
      description: translate(
        'auto.components.settings.integrations.search.7166b9090c',
        'GitHub authentication via the gh CLI.'
      ),
      keywords: kw([
        ['auto.components.settings.integrations.search.b79c21bd42', 'github'],
        ['auto.components.settings.integrations.search.41ccade05c', 'gh'],
        INTEGRATION_KW
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.linear,
      title: translate('settings.integrations.search.linearTitle', 'Linear'),
      description: translate(
        'auto.components.settings.integrations.search.16a486a49d',
        'Connect Linear to browse and link issues.'
      ),
      keywords: kw([
        ['auto.components.settings.integrations.search.7319e3015b', 'linear'],
        INTEGRATION_KW,
        API_KEY_KW,
        CONNECT_KW,
        DISCONNECT_KW
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.slack,
      title: translate('settings.integrations.search.slackTitle', 'Slack'),
      description: translate(
        'settings.integrations.search.slackDescription',
        'Connect Slack channels, threads, and messages for this profile.'
      ),
      keywords: kw([['settings.contextConnectors.search.slack', 'slack'], INTEGRATION_KW])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.timneh,
      title: translate('settings.integrations.search.timnehTitle', 'Timneh'),
      description: translate(
        'settings.integrations.search.timnehDescription',
        'Connect your local Timneh personal memory node.'
      ),
      keywords: kw([
        ['settings.contextConnectors.search.timneh', 'timneh'],
        ['settings.integrations.search.memory', 'memory'],
        INTEGRATION_KW
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.gitlab,
      title: translate(
        'auto.components.settings.integrations.search.cd74b2f587',
        'GitLab integration'
      ),
      description: translate(
        'auto.components.settings.integrations.search.6e2ab619c6',
        'GitLab authentication via the glab CLI.'
      ),
      keywords: kw([
        ['auto.components.settings.integrations.search.b939695c69', 'gitlab'],
        ['auto.components.settings.integrations.search.b40cbe5de4', 'glab'],
        INTEGRATION_KW,
        ['auto.components.settings.integrations.search.581844769a', 'mr'],
        ['auto.components.settings.integrations.search.371ee914d2', 'merge request']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.bitbucket,
      title: translate(
        'auto.components.settings.integrations.search.9e238582e8',
        'Bitbucket integration'
      ),
      description: translate(
        'auto.components.settings.integrations.search.760e2446e0',
        'Bitbucket Cloud authentication with a saved API token or environment variables.'
      ),
      keywords: kw([
        ['auto.components.settings.integrations.search.50d20817f7', 'bitbucket'],
        INTEGRATION_KW,
        PULL_REQUEST_KW,
        API_TOKEN_KW,
        CONNECT_KW,
        DISCONNECT_KW,
        ['auto.components.settings.integrations.search.20540996ef', 'credentials'],
        ['auto.components.settings.integrations.search.af5ae87847', 'access token']
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.azuredevops,
      title: translate(
        'auto.components.settings.integrations.search.b3efe7ab71',
        'Azure DevOps integration'
      ),
      description: translate(
        'auto.components.settings.integrations.search.7b1f3984bb',
        'Azure DevOps Repos authentication via token environment variables.'
      ),
      keywords: kw([
        ['auto.components.settings.integrations.search.b38b5d27f1', 'azure devops'],
        ['auto.components.settings.integrations.search.ed63380247', 'azure repos'],
        ['auto.components.settings.integrations.search.03a7b275be', 'ado'],
        INTEGRATION_KW,
        PULL_REQUEST_KW,
        API_TOKEN_KW
      ])
    },
    {
      targetSectionId: INTEGRATION_SETTING_TARGET_IDS.gitea,
      title: translate(
        'auto.components.settings.integrations.search.86a08aa60c',
        'Gitea integration'
      ),
      description: translate(
        'auto.components.settings.integrations.search.d0d019dc29',
        'Gitea authentication via API token environment variables.'
      ),
      keywords: kw([
        ['auto.components.settings.integrations.search.129fc59aa8', 'gitea'],
        ['auto.components.settings.integrations.search.33180e8c10', 'self-hosted'],
        INTEGRATION_KW,
        PULL_REQUEST_KW,
        API_TOKEN_KW
      ])
    },
    ...buildAdvancedBridgesSearchEntries()
  ]
)

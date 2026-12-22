// One made-up host for the Connections page's fixtures and tests: what each of its reads answers.
import type {
  AccountUsage,
  BotIdentities,
  ConnectionPrincipal,
  DiscoveredMcpAnswer
} from '../../../../../shared/connections/connection-views'
import type {
  ContextConnectionSummary,
  WriteApprovalRequest
} from '../../../../../shared/context-adapters/types'
import type { HubAttachAnswer, HubClientView } from '../../../../../shared/mcp-hub/hub-client-views'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'

const NOW = Date.now()
const MINUTE = 60_000

export const TEST_BOTS = [
  makeTestBot({ id: 'inbox', name: 'Inbox Bot' }),
  makeTestBot({ id: 'release', name: 'Release Bot' }),
  makeTestBot({ id: 'planner', name: 'Planner' })
]

const account = (
  connectorId: ContextConnectionSummary['connectorId'],
  displayName: string,
  accountLabel: string,
  indexedItemCount: number,
  syncedMinutesAgo: number,
  more: Partial<ContextConnectionSummary> = { hostSignIn: true }
): ContextConnectionSummary => ({
  connectorId,
  displayName,
  accountId: accountLabel,
  accountLabel,
  status: 'connected',
  capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
  indexedItemCount,
  lastSyncedAt: NOW - syncedMinutesAgo * MINUTE,
  ...more
})

export const CONNECTIONS: ContextConnectionSummary[] = [
  account('gmail', 'Gmail', 'alex@example.com', 342, 5),
  account('gmail', 'Gmail', 'team@example.com', 58, 12),
  account('github', 'GitHub', '@octo-owner', 128, 9, { accountId: 'octo-owner', hostSignIn: true }),
  account('linear', 'Linear', 'Example workspace', 41, 30, { accountId: 'example-workspace' })
]

const bot = (
  id: string,
  mode: ConnectionPrincipal['mode'],
  more: Partial<ConnectionPrincipal> = {}
): ConnectionPrincipal => ({
  id,
  type: 'bot',
  label: TEST_BOTS.find((entry) => entry.id === id)?.name ?? id,
  mode,
  isDefault: false,
  ...more
})
const agent = (
  id: string,
  mode: ConnectionPrincipal['mode'],
  more: Partial<ConnectionPrincipal> = {}
): ConnectionPrincipal => ({
  id,
  type: 'external_client',
  label: id === 'ext_claude' ? 'Claude Code' : 'Codex',
  agent: id === 'ext_claude' ? 'claude' : 'codex',
  mode,
  isDefault: true,
  ...more
})

const google = (accountId: string, more: ConnectionPrincipal[]): AccountUsage[] =>
  ['gmail', 'google_calendar', 'google_drive'].map((connectorId) => ({
    connectorId,
    accountId,
    principals: [
      bot('release', 'ask_on_write', { isDefault: true }),
      bot('planner', connectorId === 'google_calendar' ? 'auto_write' : 'read'),
      ...more,
      agent('ext_claude', 'ask_on_write'),
      agent('ext_codex', 'ask_on_write')
    ]
  }))

export const USAGE: AccountUsage[] = [
  ...google('alex@example.com', []),
  ...google('team@example.com', [bot('inbox', 'auto_write', { accounts: ['team@example.com'] })]),
  {
    connectorId: 'github',
    accountId: 'octo-owner',
    principals: [
      bot('inbox', 'off'),
      bot('release', 'auto_write', { allowedRepos: ['owner/repo', 'owner/website'] }),
      bot('planner', 'ask_on_write', { isDefault: true }),
      agent('ext_claude', 'off', { isDefault: false, yieldedTo: 'github' }),
      agent('ext_codex', 'ask_on_write')
    ]
  },
  {
    connectorId: 'linear',
    accountId: 'example-workspace',
    principals: [
      bot('inbox', 'off'),
      bot('release', 'read'),
      bot('planner', 'ask_on_write', { isDefault: true }),
      agent('ext_claude', 'ask_on_write'),
      agent('ext_codex', 'ask_on_write')
    ]
  }
]

const groups = (yields: boolean): HubClientView['groups'] => [
  { group: 'gmail', mode: 'ask_on_write', isDefault: true },
  { group: 'google_calendar', mode: 'ask_on_write', isDefault: true },
  { group: 'google_drive', mode: 'ask_on_write', isDefault: true },
  yields
    ? {
        group: 'github',
        mode: 'off',
        isDefault: false,
        own: { to: { kind: 'local-mcp', name: 'github' }, managed: false }
      }
    : { group: 'github', mode: 'ask_on_write', isDefault: true },
  { group: 'linear', mode: 'ask_on_write', isDefault: true },
  { group: 'knotport_chat', mode: 'ask_on_write', isDefault: true },
  yields
    ? { group: 'host_mcp', mode: 'off', isDefault: false }
    : { group: 'host_mcp', mode: 'ask_on_write', isDefault: false, mcpServers: ['docs'] }
]

export const CLIENTS: HubClientView[] = [
  {
    id: 'ext_claude',
    agent: 'claude',
    label: 'Claude Code',
    transport: 'stdio',
    file: '~/.claude.json',
    entryName: 'knotport',
    createdAt: NOW - 90 * MINUTE,
    lastSeenAt: NOW - 3 * MINUTE,
    groups: groups(true)
  },
  {
    id: 'ext_codex',
    agent: 'codex',
    label: 'Codex',
    transport: 'stdio',
    file: '~/.codex/config.toml',
    entryName: 'knotport',
    createdAt: NOW - 60 * MINUTE,
    lastSeenAt: null,
    groups: groups(false)
  }
]

export const PLAN: HubAttachAnswer = {
  status: 'planned',
  agent: 'cursor',
  label: 'Cursor',
  file: '~/.cursor/mcp.json',
  entryName: 'knotport',
  entry: {
    command: '/usr/local/bin/knotport',
    args: ['mcp', 'serve'],
    env: { KNOTPORT_MCP_TOKEN: 'kp_mcp_v1.…' }
  },
  offered: ['gmail', 'google_calendar', 'google_drive', 'github', 'knotport_chat'],
  skipped: [{ group: 'linear', to: { kind: 'local-mcp', name: 'linear' } }]
}

const target = (id: string, more = {}) => ({
  kind: 'client' as const,
  id,
  label: id === 'ext_claude' ? 'Claude Code' : 'Codex',
  agent: id === 'ext_claude' ? 'claude' : 'codex',
  shared: false,
  ...more
})
const botTargets = TEST_BOTS.map(({ id, name }) => ({
  kind: 'bot' as const,
  id,
  label: name,
  shared: false
}))

export const DISCOVERED: DiscoveredMcpAnswer = {
  servers: [
    {
      key: 'claude:docs',
      name: 'docs',
      detail: 'https://docs.example.com',
      transport: 'http',
      agents: ['claude'],
      projectNames: [],
      shareable: true,
      targets: [
        target('ext_claude', { blocked: 'own' }),
        target('ext_codex', { shared: true }),
        ...botTargets.map((entry) => ({ ...entry, shared: entry.id === 'inbox' }))
      ]
    },
    {
      key: 'both:weather',
      name: 'weather',
      detail: 'npx @example/weather-mcp',
      transport: 'command',
      agents: ['claude', 'cursor'],
      projectNames: [],
      shareable: true,
      targets: [target('ext_claude', { blocked: 'own' }), target('ext_codex'), ...botTargets]
    },
    {
      key: 'codex:schema',
      name: 'schema',
      detail: 'schema-mcp',
      transport: 'command',
      agents: ['codex'],
      projectNames: ['web-app'],
      shareable: true,
      targets: [
        target('ext_claude', { blocked: 'folder' }),
        target('ext_codex', { blocked: 'own' }),
        ...botTargets
      ]
    }
  ],
  claudeCloud: ['claude.ai Gmail', 'claude.ai Notion'],
  unreadable: []
}

export const IDENTITIES: BotIdentities[] = [
  {
    botId: 'release',
    name: 'Release Bot',
    identities: [
      { key: 'slack:T1', kind: 'slack', app: 'Slack', label: 'Example team', status: 'connected' },
      { key: 'app:notion', kind: 'app', app: 'Notion', status: 'needs_sign_in' }
    ]
  },
  { botId: 'inbox', name: 'Inbox Bot', identities: [] },
  { botId: 'planner', name: 'Planner', identities: [] }
]

export const APPROVALS: WriteApprovalRequest[] = [
  {
    id: 'ask-1',
    botId: 'ext:ext_claude',
    requesterLabel: 'Claude Code',
    connectorId: 'gmail',
    accountId: 'alex@example.com',
    action: 'gmail.send',
    payload: {},
    replay: {
      method: 'gmail.send',
      params: {
        to: ['sam@example.com'],
        subject: 'Agenda for Thursday',
        body: 'Hi Sam,\n\nHere is the agenda for Thursday: release status, open reviews, and the migration plan.\n\nAlex'
      }
    },
    summary: 'Send “Agenda for Thursday” to sam@example.com',
    status: 'pending',
    createdAt: NOW - 2 * MINUTE
  },
  {
    id: 'ask-2',
    botId: 'planner',
    requesterLabel: 'Planner',
    connectorId: 'github',
    accountId: 'octo-owner',
    action: 'github.comment',
    payload: { repo: 'owner/repo' },
    replay: {
      method: 'github.comment',
      params: { number: 12, body: 'The fix is on the release branch.' }
    },
    summary: 'Comment on owner/repo#12',
    status: 'pending',
    createdAt: NOW - 11 * MINUTE
  }
]

/** Every read of the page, answered by this host. */
export const connectionsAnswers = (): Record<string, unknown> => ({
  'contextAdapters.listConnections': { connections: CONNECTIONS },
  'contextAdapters.listAccountUsage': { accounts: USAGE },
  'bots.items.owner.sharedRequests': { tasks: [], approvals: APPROVALS },
  'bots.identities.list': { bots: IDENTITIES },
  'mcpHub.clients.list': { clients: CLIENTS },
  'mcpHub.clients.attach': PLAN,
  'mcpHub.discovered.list': DISCOVERED
})

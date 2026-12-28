// Settings sections whose contents arrive late, each behind a button that opens and closes it the way
// switching tabs does. tests/component-fixtures/settings-async.spec.ts holds their calls back.
import { stubBots } from '../../component-fixtures/fixture-bots'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { McpServer } from '../../../../shared/mcp-servers/mcp-servers'
import type { ContextAuditRecord } from '../../../../shared/context-adapters/types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { StatsPane } from '../stats/StatsPane'
import { AgentsPane } from './agents/AgentsPane'
import { BotSkillsSection } from './bots/BotSkillsSection'
import { BrowserUserAgentSetting } from './browser/BrowserUserAgentSetting'
import { BrowserExtensionsSection } from './browser/extensions/BrowserExtensionsSection'
import { CliSection } from './cli/install/CliSection'
import { GlobalWorktreeVisibilitySourcesSetting } from './general/GlobalWorktreeVisibilitySourcesSetting'
import { LOCAL_SETTINGS_HOST_SCOPE } from './host-scope/settings-host-scope'
import { McpServersPane } from './mcp-servers/McpServersPane'
import { SecurityAuditLogSection } from './privacy/SecurityAuditLogSection'
import { QuickCommandsPane } from './quick-commands/QuickCommandsPane'
import { SettingsGroup } from './section-layout/SettingsGroup'
import { FIXTURE_TIME, page, stubApi, WithSettings } from './settings-async-page-fixtures'
import { ManageSessionsSection } from './terminal/session-management/ManageSessionsSection'
import { GeneralRemoteServerUpdates } from './updates/GeneralRemoteServerUpdates'
import { ReleaseChannelSection } from './updates/ReleaseChannelSection'

const LOCAL = { kind: 'local' } as const

export const agents = page(
  () => (
    <WithSettings>
      {(settings, updateSettings) => (
        <AgentsPane
          settings={settings}
          updateSettings={updateSettings}
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
        />
      )}
    </WithSettings>
  ),
  () =>
    stubApi('preflight', {
      detectAgents: async () => ['claude', 'codex'],
      refreshAgents: async () => ({
        agents: ['claude', 'codex'],
        addedPathSegments: [],
        shellHydrationOk: true,
        pathSource: 'shell_hydrate',
        pathFailureReason: 'none'
      })
    })
)

const mcpServer = {
  transport: 'http',
  remote: true,
  agentsOff: [],
  workspaces: { later: true, on: [], off: [] },
  sharedProcess: false
} satisfies Omit<McpServer, 'id' | 'name' | 'detail'>

export const mcpServers = page(
  () => <McpServersPane target={LOCAL} hostName="This computer" onOpenServer={() => {}} />,
  () =>
    stubBots([], undefined, {
      results: {
        'mcpServers.list': {
          servers: [
            { ...mcpServer, id: 's1', name: 'Docs', detail: 'https://docs.example.test/mcp' },
            { ...mcpServer, id: 's2', name: 'Tracker', detail: 'https://tracker.example.test/mcp' }
          ],
          agentFiles: {}
        },
        'mcpServers.discover': {
          servers: [
            {
              key: 'd1',
              name: 'Files',
              detail: 'npx files-mcp',
              transport: 'command',
              agents: ['claude'],
              files: ['/home/fixture/.claude.json'],
              projectNames: [],
              movable: true
            }
          ]
        },
        'mcpServers.problems': { problems: {} }
      }
    })
)

export const cli = page(
  () => (
    <WithSettings>
      {(settings) => <CliSection currentPlatform="darwin" settings={settings} />}
    </WithSettings>
  ),
  () =>
    stubApi('cli', {
      getInstallStatus: async () => ({
        platform: 'darwin',
        commandName: 'knotport',
        commandPath: '/usr/local/bin/knotport',
        pathDirectory: '/usr/local/bin',
        pathConfigured: true,
        launcherPath: '/Applications/Knotport.app/Contents/Resources/bin/knotport',
        installMethod: 'symlink',
        supported: true,
        state: 'installed',
        currentTarget: '/Applications/Knotport.app/Contents/Resources/bin/knotport',
        unsupportedReason: null,
        detail: null
      })
    })
)

export const releaseChannel = page(
  () => <ReleaseChannelSection />,
  () =>
    stubApi('updater', {
      getVersion: async () => '1.9.0',
      listBuilds: async () => ({
        ok: true,
        builds: ['1.9.0', '1.8.0'].map((version) => ({
          tag: `v${version}`,
          version,
          channel: 'stable',
          name: null,
          publishedAt: '2026-12-01T00:00:00Z',
          releaseUrl: `https://example.test/v${version}`,
          installerUrl: null
        }))
      })
    })
)

const server: PublicKnownRuntimeEnvironment = {
  id: 'dev-box',
  name: 'Dev box',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  runtimeId: null,
  endpoints: [
    { id: 'dev-box-ws', kind: 'websocket', label: 'WebSocket', endpoint: 'ws://192.0.2.12:7768' }
  ],
  preferredEndpointId: 'dev-box-ws'
}

/** The paired server answers these calls, and is as new as this app. */
function stubServer(results: Record<string, unknown> = {}): void {
  const status = createCompatibleRuntimeStatusResponse(server.id)
  const answers: Record<string, unknown> = { 'status.get': status.result, ...results }
  stubApi('updater', { getVersion: async () => '1.9.0' })
  stubApi('runtimeEnvironments', {
    list: async () => [server],
    getStatus: async () => ({ ...status, result: { ...status.result, appVersion: '1.9.0' } }),
    call: async ({ method }: { method: string }) =>
      method in answers
        ? { ok: true, result: answers[method] }
        : { ok: false, error: { code: 'runtime_error', message: method } }
  })
}

export const serverUpdates = page(
  () => (
    <SettingsGroup title="Updates">
      <GeneralRemoteServerUpdates />
    </SettingsGroup>
  ),
  () => stubServer(),
  { runtimeEnvironments: [server] }
)

export const stats = page(
  () => <StatsPane title="Stats & Usage" description="What your agents did." />,
  () =>
    stubApi('stats', {
      getSummary: async () => ({
        totalAgentsSpawned: 128,
        totalPRsCreated: 24,
        totalAgentTimeMs: 7_200_000,
        firstEventAt: FIXTURE_TIME
      })
    })
)

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a fixture bot with only the fields the skills page reads.
const bot = {
  id: 'bot-1',
  hostId: 'local',
  name: 'Mara',
  agent: 'claude',
  folderWorkspaceId: 'bot-1',
  skillProjects: ['repo-1']
} as unknown as Bot & { hostId: 'local' }

export const botSkills = page(
  () => <BotSkillsSection bot={bot} onChange={() => {}} />,
  () =>
    stubBots([bot], undefined, {
      results: {
        'bots.skillProjects.scan': {
          projects: [
            {
              repoId: 'repo-1',
              name: 'website',
              status: 'local',
              skillsDir: '/home/fixture/website/.claude/skills',
              skills: [
                { name: 'release', description: 'Cut a release.' },
                { name: 'review', description: null }
              ]
            }
          ],
          own: {
            skillsDir: '/home/fixture/bots/mara/skills',
            skills: [{ name: 'notes', description: 'Keep notes.', folder: 'notes' }],
            agentOnly: []
          }
        }
      }
    })
)

const auditRow = {
  botId: 'bot-1',
  connectorId: 'github',
  operation: 'read',
  decision: 'allow',
  reason: 'allowed',
  callerIsOwner: true
} as const

export const auditLog = page(
  () => <SecurityAuditLogSection />,
  () => {
    const logs = [1, 2, 3].map((index) => ({
      ...auditRow,
      id: `log-${index}`,
      timestamp: FIXTURE_TIME - index * 60_000
    })) satisfies Record<keyof Pick<ContextAuditRecord, 'id' | 'timestamp'>, unknown>[]
    stubBots([], undefined, { results: { 'contextAdapters.listAuditLogs': { logs } } })
  }
)

export const sessions = page(
  () => <ManageSessionsSection />,
  () =>
    stubApi('pty', {
      management: {
        ...window.api.pty.management,
        listSessions: async () => ({
          sessions: [1, 2, 3].map((index) => ({
            sessionId: `session-${index}`,
            state: 'running',
            shellState: 'ready',
            isAlive: true,
            pid: 4000 + index,
            cwd: `/home/fixture/project-${index}`,
            cols: 120,
            rows: 40,
            createdAt: FIXTURE_TIME,
            protocolVersion: 1
          })),
          degraded: false
        })
      }
    })
)

export const browser = page(
  () => (
    <WithSettings>
      {(settings, updateSettings) => (
        <div className="space-y-6">
          <SettingsGroup title="Identity">
            <BrowserUserAgentSetting />
          </SettingsGroup>
          <BrowserExtensionsSection
            profileId="default"
            profileLabel="Default"
            settings={settings}
            updateSettings={updateSettings}
          />
        </div>
      )}
    </WithSettings>
  ),
  () =>
    stubApi('browser', {
      identityGet: async () => ({
        identity: {
          state: 'valid',
          appliedMode: 'native',
          configuredMode: 'native',
          explicitSelection: true,
          migrationNoticePending: false,
          restartRequired: false
        },
        migrationNotice: null
      }),
      extensionsList: async () => ({
        active: true,
        extensions: ['Reader', 'Colour picker'].map((name) => ({
          id: name,
          name,
          version: '1.2.0',
          source: 'webstore',
          path: `/home/fixture/extensions/${name}`,
          enabled: true,
          iconDataUrl: null,
          hasOptionsPage: false,
          permissions: [],
          loadError: null,
          heldUpdateVersion: null
        }))
      }),
      onExtensionsChanged: () => () => {}
    })
)

export const worktreeVisibility = page(
  () => (
    <SettingsGroup title="Worktrees">
      <GlobalWorktreeVisibilitySourcesSetting hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
    </SettingsGroup>
  ),
  () => stubApi('settings', { get: async () => getDefaultSettings('/home/fixture') })
)

export const quickCommands = page(
  () => <WithSettings>{(settings) => <QuickCommandsPane settings={settings} />}</WithSettings>,
  () =>
    stubServer({
      'settings.getTerminalQuickCommands': {
        terminalQuickCommands: ['Build', 'Test'].map((label) => ({
          id: label,
          label,
          action: 'terminal-command',
          command: `pnpm ${label.toLowerCase()}`,
          appendEnter: true,
          scope: { type: 'global' }
        }))
      }
    }),
  { runtimeEnvironments: [server] }
)

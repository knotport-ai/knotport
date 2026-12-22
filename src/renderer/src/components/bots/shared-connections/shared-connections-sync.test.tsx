// @vitest-environment happy-dom
// One bot's Connectors tab, another's, and Settings › Connections, open on one host that keeps state.
import { readFileSync } from 'node:fs'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { resetSharedTaskRequestsStore } from '@/components/bots/items/shared-task-requests-store'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import timnehMark from '@/assets/connector-brands/timneh.svg'
import { useBots } from '@/lib/bot-catalog'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import type { Bot } from '../../../../../shared/bot-types'
import { withMcpServer } from '../../../../../shared/bots/bot-mcp-servers'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type {
  BotConnectorPermissionMode,
  ContextConnectionSummary
} from '../../../../../shared/context-adapters/types'
import { ALL_MCP_SERVER_WORKSPACES } from '../../../../../shared/mcp-servers/mcp-servers'
import { ConnectionsOverview } from '../../settings/integrations/ConnectionsOverview'
import { connectorDisplayName } from '../../settings/integrations/context-connector-rows'
import { pickFromMenu } from '../../settings/integrations/connections-page-test-harness'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../../settings/host-scope/settings-host-scope'
import { BotSharedConnections, useBotSharedConnections } from './BotSharedConnections'
import { SharedMcpAddFlow } from './SharedMcpAddFlow'

type Params = Record<string, unknown>
const grantKey = (botId: unknown, connectorId: unknown): string =>
  `${String(botId)}:${String(connectorId)}`

/** Answers as the host does: every bot has a service at its asking default until its owner says otherwise. */
class StatefulHost {
  connections: ContextConnectionSummary[] = []
  servers: McpServerView[] = []
  bots: Bot[] = ['Alpha', 'Beta'].map((name) =>
    makeTestBot({ id: name.toLowerCase(), name, agent: 'claude', hostMcpServers: true })
  )
  readonly chosen = new Map<string, BotConnectorPermissionMode>()

  private readonly answers: Record<string, (params: Params) => unknown> = {
    'contextAdapters.listConnections': () => ({ connections: this.connections }),
    'contextAdapters.connectConnector': ({ connectorId }) => {
      const connection: ContextConnectionSummary = {
        connectorId: String(connectorId),
        displayName: connectorDisplayName(String(connectorId)),
        accountId: 'local',
        accountLabel: `${String(connectorId)} account`,
        status: 'connected',
        capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true }
      }
      this.connections = [...this.connections, connection]
      return { status: 'connected', connection }
    },
    'contextAdapters.disconnectConnector': ({ connectorId }) => {
      this.connections = this.connections.filter((entry) => entry.connectorId !== connectorId)
      return {}
    },
    'contextAdapters.listAccountUsage': () => ({
      accounts: this.connections.map(({ connectorId, accountId }) => ({
        connectorId,
        accountId,
        principals: this.bots.map(({ id, name }) => ({
          id,
          type: 'bot',
          label: name,
          mode: this.chosen.get(grantKey(id, connectorId)) ?? 'ask_on_write',
          isDefault: !this.chosen.has(grantKey(id, connectorId))
        }))
      }))
    }),
    'contextAdapters.setBotPermission': ({ botId, connectorId, mode }) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the menu offers only these modes.
      this.chosen.set(grantKey(botId, connectorId), mode as BotConnectorPermissionMode)
      return {}
    },
    'mcpServers.list': () => ({ servers: this.servers, agentFiles: {} }),
    'mcpServers.add': ({ source, name }) => {
      const server: McpServerView = {
        id: `srv-${this.servers.length}`,
        name: String(name),
        detail: String(source),
        transport: 'http',
        remote: false,
        agentsOff: [],
        workspaces: ALL_MCP_SERVER_WORKSPACES,
        sharedProcess: false
      }
      this.servers = [...this.servers, server]
      return { server }
    },
    'bots.tools.setHostMcpServers': ({ botId, serverName, enabled }) => {
      this.bots = this.bots.map((bot) =>
        bot.id === botId
          ? { ...bot, ...withMcpServer(bot, String(serverName), enabled === true) }
          : bot
      )
      return {}
    },
    'bots.list': () => ({ bots: this.bots }),
    'bots.items.owner.sharedRequests': () => ({ tasks: [], approvals: [] }),
    'bots.identities.list': () => ({ bots: [] }),
    'mcpHub.clients.list': () => ({ clients: [] }),
    'mcpHub.discovered.list': () => ({ servers: [], claudeCloud: [], unreadable: [] })
  }

  call = async (method: string, params: Params = {}): Promise<unknown> =>
    structuredClone(this.answers[method]?.(params) ?? {})
}

let host = new StatefulHost()
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (_target: unknown, method: string, params?: Params) => host.call(method, params)
}))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() })
}))

function Tab({ botId }: { botId: string }): React.JSX.Element | null {
  const bot = useBots().find(({ id }) => id === botId)
  return bot ? <TabOf bot={bot} /> : null
}

function TabOf({ bot }: { bot: Bot }): React.JSX.Element {
  const shared = useBotSharedConnections(bot, true)
  const [adding, setAdding] = useState(false)
  return (
    <div data-testid={bot.id}>
      <BotSharedConnections
        bot={bot}
        shared={shared}
        disabled={false}
        heading=""
        googleHasPage={false}
      />
      <button type="button" onClick={() => setAdding(true)}>
        Add Linear server
      </button>
      {adding ? (
        <SharedMcpAddFlow bot={bot} start="linear" onClose={() => setAdding(false)} />
      ) : null}
      {shared.host.dialog}
    </div>
  )
}

beforeEach(() => {
  host = new StatefulHost()
  resetSharedTaskRequestsStore()
  publishBots(host.bots)
  render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <Tab botId="alpha" />
        <Tab botId="beta" />
        <div data-testid="settings">
          <ConnectionsOverview hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
        </div>
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
})
afterEach(cleanup)

const at = (place: 'alpha' | 'beta' | 'settings') => within(screen.getByTestId(place))
const access = (place: 'alpha' | 'beta', mode: string) =>
  at(place).findByRole('button', { name: `Bot access for Timneh, ${mode}` })

async function connectTimnehFrom(place: 'alpha' | 'beta'): Promise<void> {
  fireEvent.click(await at(place).findByRole('button', { name: 'Connect · Timneh' }))
  await access(place, 'Ask on write')
}

it('connects an account from one bot’s tab for every bot, and turns it off for one alone', async () => {
  await connectTimnehFrom('alpha')
  await access('beta', 'Ask on write')
  fireEvent.click(await at('settings').findByRole('button', { name: 'Who can use Timneh' }))
  expect(await at('settings').findByRole('button', { name: /Beta.*, Ask on write$/ })).toBeTruthy()

  await pickFromMenu(await access('beta', 'Ask on write'), /^Off/)
  await access('beta', 'Off')
  expect(await at('settings').findByRole('button', { name: /Beta.*, Off$/ })).toBeTruthy()
  expect(at('settings').getByRole('button', { name: /Alpha.*, Ask on write$/ })).toBeTruthy()
  await access('alpha', 'Ask on write')
})

it('follows a change made in Settings, and an account signed out there', async () => {
  await connectTimnehFrom('beta')
  fireEvent.click(await at('settings').findByRole('button', { name: 'Who can use Timneh' }))
  await pickFromMenu(
    await at('settings').findByRole('button', { name: /Alpha.*, Ask on write$/ }),
    /^Read/
  )
  await access('alpha', 'Read')
  await access('beta', 'Ask on write')

  await pickFromMenu(
    await at('settings').findByRole('button', { name: 'More actions for Timneh' }),
    'Revoke…'
  )
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('radio', { name: 'Sign out on this computer' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Sign out' }))
  for (const place of ['alpha', 'beta'] as const) {
    expect(await at(place).findByRole('button', { name: 'Connect · Timneh' })).toBeTruthy()
  }
})

it('adds an MCP server from one bot’s tab for every bot, and turns it off for one alone', async () => {
  fireEvent.click(at('alpha').getByRole('button', { name: 'Add Linear server' }))
  const forBeta = await at('beta').findByRole('switch', { name: 'Linear for Beta' })
  expect(forBeta.getAttribute('aria-checked')).toBe('true')
  // The account named Linear has a row of its own above.
  const servers = (await at('settings').findByText('Shared MCP servers')).closest('section')
  fireEvent.click(await within(servers!).findByRole('button', { name: 'Who can use Linear' }))
  const inSettings = await at('settings').findByRole('switch', { name: 'Linear for Beta' })
  expect(inSettings.getAttribute('aria-checked')).toBe('true')

  fireEvent.click(forBeta)
  await waitFor(() => expect(inSettings.getAttribute('aria-checked')).toBe('false'))
  expect(forBeta.getAttribute('aria-checked')).toBe('false')
  for (const place of ['alpha', 'settings'] as const) {
    expect(
      at(place).getByRole('switch', { name: 'Linear for Alpha' }).getAttribute('aria-checked')
    ).toBe('true')
  }
})

it.each(['light', 'dark'])('draws Timneh’s own mark in both places on a %s page', async (theme) => {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  await at('alpha').findByText('Timneh')
  for (const place of ['alpha', 'settings'] as const) {
    await waitFor(() => {
      const badge = screen.getByTestId(place).querySelector('[data-integration-icon-badge=timneh]')
      expect(badge?.querySelector('img')?.getAttribute('src')).toBe(timnehMark)
    })
  }
  // Drawn in its own colors, so neither theme's text color can repaint it.
  const drawn = readFileSync('src/renderer/src/assets/connector-brands/timneh.svg', 'utf8')
  expect(drawn.match(/fill="#/g)?.length).toBeGreaterThan(5)
  expect(drawn).not.toContain('currentColor')
  document.documentElement.classList.remove('dark')
})

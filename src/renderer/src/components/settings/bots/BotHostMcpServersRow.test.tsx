// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { Bot } from '../../../../../shared/bot-types'
import { ALL_MCP_SERVER_WORKSPACES } from '../../../../../shared/mcp-servers/mcp-servers'
import { hostStates } from '../mcp-servers/use-mcp-servers'
import { BotHostMcpServersRow } from './BotHostMcpServersRow'

const client = vi.hoisted(() => ({
  readMcpServerList: vi.fn(),
  discoverMcpServers: vi.fn(),
  readMcpServerProblems: vi.fn(),
  cancelMcpServerProblems: vi.fn()
}))
// Another window changing the host's servers is what reads them again here.
const changes = vi.hoisted((): { listeners: (() => void)[] } => ({ listeners: [] }))

vi.mock('@/runtime/mcp-servers/mcp-servers-client', () => client)
vi.mock('@/lib/mcp-servers-changed-window-event', () => ({
  onMcpServersChanged: (listener: () => void) => {
    changes.listeners.push(listener)
    return () => undefined
  }
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the row reads only these fields of the bot.
const bot = { id: 'ivy', hostId: 'local', agent: 'claude', hostMcpServers: true } as unknown as Bot
const REFUSED = 'Couldn’t refresh MCP servers. Showing the last read.'
const server = {
  id: 'linear',
  name: 'linear',
  detail: 'https://mcp.linear.example',
  transport: 'http',
  remote: false,
  agentsOff: [],
  workspaces: ALL_MCP_SERVER_WORKSPACES,
  sharedProcess: false
}
const listed = { servers: [server], agentFiles: {} }

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  hostStates.entries.clear()
  changes.listeners = []
  client.readMcpServerList.mockReset()
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  logged.mockRestore()
})

async function readAgain(): Promise<void> {
  await act(async () => {
    for (const listener of changes.listeners) {
      listener()
    }
  })
}

const BLOCKED = 'Blocked by your organization’s Claude settings'
// The shape the host answers with when the organization's Claude settings refuse MCP servers.
const blocked = { ...listed, agentProblems: { claude: { kind: 'blocked', detail: BLOCKED } } }

async function showRow(): Promise<void> {
  render(
    <I18nProvider>
      <TooltipProvider>
        <BotHostMcpServersRow bot={bot} enabled />
      </TooltipProvider>
    </I18nProvider>
  )
  await act(async () => {})
}

const statuses = (): (string | null)[] =>
  screen.queryAllByRole('status').map((node) => node.textContent)

it('keeps the names it read and says once that a later read was refused, until one answers', async () => {
  const reason = new Error('host socket closed')
  client.readMcpServerList.mockResolvedValueOnce(listed)
  await showRow()
  expect(screen.getByText('Linear')).toBeTruthy()
  expect(screen.queryByText(REFUSED)).toBeNull()

  client.readMcpServerList.mockRejectedValueOnce(reason)
  await readAgain()
  expect(screen.getByText('Linear')).toBeTruthy()
  expect(screen.getAllByRole('status').map((node) => node.textContent)).toEqual([REFUSED])
  expect(logged).toHaveBeenCalledWith('[mcp-servers] list read failed', reason)

  client.readMcpServerList.mockResolvedValueOnce(listed)
  await readAgain()
  expect(screen.queryByText(REFUSED)).toBeNull()
  expect(screen.getByText('Linear')).toBeTruthy()
})

it('says a refused refresh under the agent’s restriction too, and takes it away when a read answers', async () => {
  client.readMcpServerList.mockResolvedValueOnce(blocked)
  await showRow()
  expect(screen.getByText(BLOCKED)).toBeTruthy()
  expect(statuses()).toEqual([])

  client.readMcpServerList.mockRejectedValueOnce(new Error('host socket closed'))
  await readAgain()
  expect(screen.getByText(BLOCKED)).toBeTruthy()
  expect(statuses()).toEqual([REFUSED])

  client.readMcpServerList.mockResolvedValueOnce(blocked)
  await readAgain()
  expect(screen.getByText(BLOCKED)).toBeTruthy()
  expect(statuses()).toEqual([])
})

it('shows the names once a read no longer carries the agent’s restriction', async () => {
  client.readMcpServerList.mockResolvedValueOnce(blocked)
  await showRow()
  client.readMcpServerList.mockResolvedValueOnce(listed)
  await readAgain()
  expect(screen.queryByText(BLOCKED)).toBeNull()
  expect(screen.getByText('Linear')).toBeTruthy()
  expect(statuses()).toEqual([])
})

it('says a first read once while it reads and once when it is refused, with one Try again', async () => {
  const first = Promise.withResolvers<typeof listed>()
  client.readMcpServerList.mockReturnValueOnce(first.promise)
  await showRow()
  expect(screen.getByRole('status', { name: 'Reading MCP servers…' })).toBeTruthy()
  await act(async () => first.reject(new Error('host socket closed')))
  expect(statuses()).toEqual(['Couldn’t load MCP servers'])
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
})

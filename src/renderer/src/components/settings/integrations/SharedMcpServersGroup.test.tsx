// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { I18nProvider } from '@/i18n/I18nProvider'
import { ALL_MCP_SERVER_WORKSPACES } from '../../../../../shared/mcp-servers/mcp-servers'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { hostStates } from '../mcp-servers/use-mcp-servers'
import { SharedMcpServersGroup } from './SharedMcpServersGroup'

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
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [] }))
vi.mock('./SharedMcpServerDialogs', () => ({
  useSharedMcpServerDialogs: () => ({
    add: () => undefined,
    signIn: () => undefined,
    dialogs: null
  })
}))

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

it('keeps the servers it read and says once that a later read was refused, until one answers', async () => {
  const reason = new Error('host socket closed')
  client.readMcpServerList.mockResolvedValueOnce(listed)
  render(
    <I18nProvider>
      <TooltipProvider>
        <SharedMcpServersGroup hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
      </TooltipProvider>
    </I18nProvider>
  )
  await act(async () => {})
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

// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { hostStates } from '../../mcp-servers/use-mcp-servers'
import { McpRepoServersSection } from './McpRepoServersSection'

const client = vi.hoisted(() => ({
  readMcpServerList: vi.fn(),
  discoverMcpServers: vi.fn(),
  readMcpServerProblems: vi.fn(),
  cancelMcpServerProblems: vi.fn(),
  setMcpServerWorkspaces: vi.fn()
}))

vi.mock('@/runtime/mcp-servers/mcp-servers-client', () => client)
vi.mock('./use-repo-mcp-configs', () => ({
  useRepoMcpConfigs: () => ({ visibleConfigs: [], loading: false, loadConfigs: async () => {} })
}))
vi.mock('../../host-scope/use-host-setting', () => ({
  useSettingsHostLabel: () => 'This computer'
}))
vi.mock('../../mcp-servers/McpServersAddDialog', () => ({ McpServersAddDialog: () => null }))
vi.mock('../../mcp-servers/McpServerSignInDialog', () => ({ McpServerSignInDialog: () => null }))

const repo: Repo = {
  id: 'repo-1',
  displayName: 'website',
  path: '/workspace/website',
  badgeColor: '#0f766e',
  repoIcon: { type: 'lucide', name: 'Rocket' },
  kind: 'git',
  addedAt: 1
}

beforeEach(() => {
  hostStates.entries.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('logs why the servers could not be read, once for each read, and says it plainly', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const reason = new Error('host socket closed')
  client.readMcpServerList.mockRejectedValue(reason)
  render(<McpRepoServersSection repo={repo} target={{ kind: 'local' }} />)
  await act(async () => {})
  expect(screen.getByText('Couldn’t load MCP servers')).toBeTruthy()
  expect(screen.queryByText(/host socket closed/)).toBeNull()
  const reads = () =>
    logged.mock.calls.filter(([line]) => line === '[mcp-servers] repository list read failed')
  expect(reads()).toEqual([['[mcp-servers] repository list read failed', reason]])

  await act(async () => screen.getByRole('button', { name: 'Try again' }).click())
  expect(reads()).toHaveLength(2)
})

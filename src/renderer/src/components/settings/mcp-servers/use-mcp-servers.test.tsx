// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DiscoveredMcpServer } from '../../../../../shared/mcp-servers/mcp-servers'
import { hostStates, useMcpServers } from './use-mcp-servers'

const client = vi.hoisted(() => ({
  readMcpServerList: vi.fn(),
  discoverMcpServers: vi.fn(),
  readMcpServerProblems: vi.fn(),
  cancelMcpServerProblems: vi.fn()
}))

vi.mock('@/runtime/mcp-servers/mcp-servers-client', () => client)

const LOCAL = { kind: 'local' } as const

function list(...ids: string[]) {
  return { servers: ids.map((id) => ({ id, name: id, detail: `https://${id}.example.test/mcp` })) }
}

const found: DiscoveredMcpServer = {
  key: 'found',
  name: 'Files',
  detail: 'npx files-mcp',
  transport: 'command',
  agents: ['claude'],
  files: [],
  projectNames: [],
  movable: true
}

async function open() {
  const view = renderHook(() => useMcpServers(LOCAL, true))
  await act(async () => {})
  const rows = () => ({
    list: view.result.current.list?.servers.map(({ id }) => id),
    found: view.result.current.discovered.map(({ key }) => key),
    error: view.result.current.error
  })
  return { ...view, rows, refresh: () => act(async () => view.result.current.refresh()) }
}

beforeEach(() => {
  hostStates.entries.clear()
  client.readMcpServerList.mockReset().mockResolvedValue(list('docs'))
  client.discoverMcpServers.mockReset().mockResolvedValue([found])
  client.readMcpServerProblems.mockReset().mockResolvedValue({})
})

afterEach(cleanup)

it('keeps the servers found before when looking for them fails', async () => {
  const { rows, refresh } = await open()
  expect(rows()).toEqual({ list: ['docs'], found: ['found'], error: null })

  client.readMcpServerList.mockResolvedValue(list('docs', 'tracker'))
  client.discoverMcpServers.mockRejectedValueOnce(new Error('agent files are locked'))
  await refresh()
  expect(rows()).toEqual({
    list: ['docs', 'tracker'],
    found: ['found'],
    error: expect.any(String)
  })

  // An answer with none is an answer.
  client.discoverMcpServers.mockResolvedValueOnce([])
  await refresh()
  expect(rows()).toEqual({ list: ['docs', 'tracker'], found: [], error: null })
})

it('keeps the list when only reading it fails', async () => {
  const { rows, refresh } = await open()
  client.readMcpServerList.mockRejectedValueOnce(new Error('server list is busy'))
  client.discoverMcpServers.mockResolvedValueOnce([])
  await refresh()
  expect(rows()).toEqual({
    list: ['docs'],
    found: [],
    error: expect.any(String)
  })
})

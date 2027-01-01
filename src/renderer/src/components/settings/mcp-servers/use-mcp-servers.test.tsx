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

it('tells onRead how each read settled, with its reasons, and keeps what it kept', async () => {
  const onRead = vi.fn()
  const view = renderHook(() => useMcpServers(LOCAL, true, onRead))
  await act(async () => {})
  expect(onRead).toHaveBeenCalledTimes(1)
  expect(onRead).toHaveBeenLastCalledWith({
    listed: { status: 'fulfilled', value: list('docs') },
    looked: { status: 'fulfilled', value: [found] },
    landed: true
  })

  const reason = new Error('agent files are locked')
  client.discoverMcpServers.mockRejectedValueOnce(reason)
  await act(async () => view.result.current.refresh())
  expect(onRead).toHaveBeenCalledTimes(2)
  expect(onRead).toHaveBeenLastCalledWith({
    listed: { status: 'fulfilled', value: list('docs') },
    looked: { status: 'rejected', reason },
    landed: true
  })
  expect(view.result.current.discovered).toEqual([found])
  expect(view.result.current.error).toEqual(expect.any(String))
})

it('says a read that a newer one overtook did not land', async () => {
  const onRead = vi.fn()
  let answerFirst: (value: ReturnType<typeof list>) => void = () => {}
  client.readMcpServerList.mockImplementationOnce(
    () => new Promise((resolve) => (answerFirst = resolve))
  )
  const view = renderHook(() => useMcpServers(LOCAL, true, onRead))
  await act(async () => view.result.current.reload())
  await act(async () => answerFirst(list('stale')))
  expect(onRead.mock.calls.map(([{ landed }]) => landed)).toEqual([true, false])
  expect(view.result.current.list?.servers.map(({ id }) => id)).toEqual(['docs'])
})

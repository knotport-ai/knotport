import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { HUB_PROXY_CALL_METHOD, HubHostMcpProxy, type HubHostMcpDeps } from './hub-host-mcp-proxy'
import type { HubUpstream } from './hub-upstream-connection'

const CLIENT = { agent: 'claude' }
const ON = { mode: 'ask_on_write' as const, scope: {} }

const TOOLS: Tool[] = [
  { name: 'find', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'add', inputSchema: { type: 'object' } }
]
const entry = (id: string, name: string, args: string[] = []) => ({
  id,
  server: { name, command: 'server', args }
})

const upstreamCall = vi.fn<HubUpstream['call']>()
const close = vi.fn()
let ended: boolean
let deps: { [K in keyof Required<HubHostMcpDeps>]: Required<HubHostMcpDeps>[K] }
let proxy: HubHostMcpProxy

beforeEach(() => {
  ended = false
  close.mockReset()
  upstreamCall.mockReset().mockResolvedValue({ content: [{ type: 'text', text: 'found it' }] })
  deps = {
    servers: vi.fn(async () => [entry('notes-id', 'notes'), entry('board-id', 'my board')]),
    ownNames: vi.fn(async () => []),
    connection: vi.fn(async () => ({
      on: true as const,
      url: 'http://127.0.0.1:1/x',
      headers: { authorization: 'Bearer secret' }
    })),
    open: vi.fn(async () => ({
      tools: async () => TOOLS,
      call: upstreamCall,
      close,
      closed: () => ended
    })),
    verify: vi.fn(),
    idleMs: 60_000
  }
  proxy = new HubHostMcpProxy(deps)
})
afterEach(() => proxy.close())

const names = async (grant: Parameters<HubHostMcpProxy['list']>[1], client = CLIENT) =>
  (await proxy.list(client, grant)).map(({ name }) => name)

describe('tools of the shared servers', () => {
  it('names each by its server, and only reads under a read grant', async () => {
    expect(await names(ON)).toEqual([
      'notes__find',
      'notes__add',
      'my_board__find',
      'my_board__add'
    ])
    expect(await names({ mode: 'read', scope: {} })).toEqual(['notes__find', 'my_board__find'])
    expect(await names({ mode: 'off', scope: {} })).toEqual([])
    expect(await names(null)).toEqual([])
  })

  it('leaves out servers the grant does not name and ones the agent has itself', async () => {
    expect(await names({ ...ON, scope: { mcpServers: ['notes'] } })).toEqual([
      'notes__find',
      'notes__add'
    ])
    vi.mocked(deps.ownNames).mockResolvedValue(['notes'])
    expect(await names(ON)).toEqual(['my_board__find', 'my_board__add'])
  })

  it('leaves out a server that fails or whose tools changed, and keeps the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.mocked(deps.verify).mockImplementation((serverId) => {
      if (serverId === 'notes-id') {
        throw new Error('drift')
      }
    })
    expect(await names(ON)).toEqual(['my_board__find', 'my_board__add'])
    await expect(proxy.call(CLIENT, ON, 'notes__find', {})).rejects.toThrow('drift')
    warn.mockRestore()
  })
})

describe('a call', () => {
  it('runs a read and says only what the tool said', async () => {
    const read = await proxy.call(CLIENT, ON, 'notes__find', { q: 'a' })
    expect(read?.operation).toBe('read')
    expect(await read?.run()).toBe('found it')
    expect(upstreamCall).toHaveBeenCalledWith('find', { q: 'a' }, undefined)
  })

  it('takes a tool that says nothing about itself as a write the owner can approve', async () => {
    const write = await proxy.call(CLIENT, ON, 'my_board__add', { title: 'x' })
    expect(write).toMatchObject({
      operation: 'write',
      summary: 'Run add on my board',
      call: {
        method: HUB_PROXY_CALL_METHOD,
        params: { serverId: 'board-id', tool: 'add', arguments: { title: 'x' } }
      }
    })
    expect(upstreamCall).not.toHaveBeenCalled()
  })

  it('knows no tool outside the shared servers', async () => {
    expect(await proxy.call(CLIENT, ON, 'other__find', {})).toBeNull()
    expect(await proxy.call(CLIENT, ON, 'notes__gone', {})).toBeNull()
    expect(
      await proxy.call(CLIENT, { ...ON, scope: { mcpServers: [] } }, 'notes__find', {})
    ).toBeNull()
  })

  it("passes on a tool's own failure", async () => {
    upstreamCall.mockResolvedValue({ isError: true, content: [{ type: 'text', text: 'no board' }] })
    const read = await proxy.call(CLIENT, ON, 'notes__find', {})
    await expect(read?.run()).rejects.toThrow('no board')
  })
})

describe('an approved call', () => {
  const params = { serverId: 'notes-id', tool: 'add', arguments: { title: 'x' } }

  it('runs once more through the grant', async () => {
    expect(await proxy.replay(CLIENT, ON, params)).toBe('found it')
    expect(upstreamCall).toHaveBeenCalledTimes(1)
  })

  it('is refused once the server is no longer shared', async () => {
    await expect(
      proxy.replay(CLIENT, { ...ON, scope: { mcpServers: ['my board'] } }, params)
    ).rejects.toThrow('no longer shared')
    await expect(proxy.replay(CLIENT, null, params)).rejects.toThrow('no longer shared')
    expect(upstreamCall).not.toHaveBeenCalled()
  })
})

describe('the connection', () => {
  const only = { ...ON, scope: { mcpServers: ['notes'] } }

  it('is kept between calls, and opened again once it ended or its server was edited', async () => {
    await Promise.all([names(only), names(only)])
    await names(only)
    expect(deps.open).toHaveBeenCalledTimes(1)
    ended = true
    await names(only)
    expect(deps.open).toHaveBeenCalledTimes(2)
    ended = false
    vi.mocked(deps.servers).mockResolvedValue([entry('notes-id', 'notes', ['--new'])])
    await names(only)
    expect(deps.open).toHaveBeenCalledTimes(3)
  })

  it('closes when nobody uses it', async () => {
    proxy = new HubHostMcpProxy({ ...deps, idleMs: 5 })
    await names(only)
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  })

  it('is tried again after a failed start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.mocked(deps.open).mockRejectedValueOnce(new Error('not found'))
    expect(await names(only)).toEqual([])
    expect(await names(only)).toHaveLength(2)
    warn.mockRestore()
  })
})

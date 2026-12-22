import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RpcContext } from '../core'

const admin = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  detach: vi.fn(async () => ({})),
  setGrant: vi.fn(async () => ({})),
  find: vi.fn(() => ({})),
  rename: vi.fn(async () => ({})),
  setManaged: vi.fn(async () => ({})),
  doctor: vi.fn(async () => [])
}))
const attach = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock('../../mcp-hub-clients-runtime', () => ({
  hubClientsAdmin: () => admin,
  hubAttachOf: () => ({ attach, entryOf: attach })
}))

const { MCP_HUB_CLIENT_METHODS } = await import('./mcp-hub-clients')

const SHELL: Partial<RpcContext> = { caller: { kind: 'local-cli' }, callerScope: { kind: 'owner' } }
const WINDOW: Partial<RpcContext> = { caller: { kind: 'desktop' } }
const PHONE: Partial<RpcContext> = {
  pairedDeviceId: 'phone-1',
  callerScope: { kind: 'mobile' },
  caller: { kind: 'paired-device', deviceId: 'phone-1' }
}
const AGENTS: [string, Partial<RpcContext>][] = [
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the kind.
  ['an agent session', { caller: { kind: 'agent-session' } as never }],
  ['a brokered agent', { ...SHELL, agentBrokerChannel: true }],
  [
    "an agent session's shell",
    { ...SHELL, orchestrationCompatibilityEvidence: { agentSessionId: 's' } }
  ],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers only ask whether there is a plugin.
  ['a plugin', { ...WINDOW, plugin: { key: 'p' } as never }],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the kind.
  ['an approved write', { caller: { kind: 'approved-write' } as never }],
  ['the hub itself', { caller: { kind: 'mcp-hub', clientId: 'ext_1' } }],
  [
    'an agent on a paired computer',
    { caller: { kind: 'paired-device', deviceId: 'd', agent: true } }
  ]
]
const CHANGES: [string, Record<string, unknown>][] = [
  ['mcpHub.clients.attach', { agent: 'claude' }],
  ['mcpHub.clients.detach', { client: 'claude' }],
  ['mcpHub.clients.entry', { client: 'claude' }],
  ['mcpHub.clients.rename', { client: 'claude', label: 'Work' }],
  ['mcpHub.clients.setGrant', { client: 'claude', group: 'gmail', mode: 'read' }],
  ['mcpHub.clients.setManaged', { client: 'claude', group: 'github', managed: true }]
]

function call(name: string, params: unknown, context: Partial<RpcContext>): Promise<unknown> {
  const method = MCP_HUB_CLIENT_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`No method ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the caller.
  const full = { runtime: {}, ...context } as unknown as RpcContext
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each case gives its method the parameters it takes.
  return (async (): Promise<unknown> => await method.handler(params as never, full))()
}

beforeEach(() => vi.clearAllMocks())

describe('who decides which agents use Knotport', () => {
  it.each(CHANGES)(
    "%s answers the owner's window and shell, and nobody else",
    async (name, params) => {
      await call(name, params, WINDOW)
      await call(name, params, SHELL)
      for (const [, context] of [...AGENTS, ['a phone', PHONE] as const]) {
        await expect(call(name, params, context)).rejects.toThrow('Only the owner')
      }
    }
  )

  it("lists for the owner's phone, but for no agent", async () => {
    expect(await call('mcpHub.clients.list', {}, PHONE)).toEqual({ clients: [] })
    for (const [, context] of AGENTS) {
      await expect(call('mcpHub.clients.list', {}, context)).rejects.toThrow('Only the owner')
    }
  })

  it('takes a widening change from a shell only once confirmed', async () => {
    for (const change of [
      { group: 'gmail', mode: 'auto_write' },
      { group: 'apple-calendar', mode: 'read' }
    ]) {
      const params = { client: 'claude', ...change }
      await expect(call('mcpHub.clients.setGrant', params, SHELL)).rejects.toThrow(
        'interactive terminal'
      )
      await call('mcpHub.clients.setGrant', { ...params, confirmed: true }, SHELL)
      await call('mcpHub.clients.setGrant', params, WINDOW)
    }
    expect(admin.setGrant).toHaveBeenCalledTimes(4)
  })
})

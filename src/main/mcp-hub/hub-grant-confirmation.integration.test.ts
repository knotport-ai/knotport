// The whole way of `knotport mcp grant`: the command, the method it calls and the stored grant.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MCP_CLIENTS_HANDLERS } from '../../cli/mcp/mcp-clients'
import type { RuntimeClient } from '../../cli/runtime/client'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import {
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from '../context-adapters/context-adapter-runtime'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { seedExternalClientGrants } from '../context-adapters/external-client-grants'
import { runWithActiveRpcCaller } from '../runtime/rpc/callers/active-call'
import type { RpcContext } from '../runtime/rpc/core'
import { HubClientsAdmin } from './hub-clients-admin'

const hub = vi.hoisted((): { admin: unknown } => ({ admin: null }))
vi.mock('../runtime/mcp-hub-clients-runtime', () => ({
  hubClientsAdmin: () => hub.admin,
  hubAttachOf: () => null
}))
const { MCP_HUB_CLIENT_METHODS } = await import('../runtime/rpc/methods/mcp-hub-clients')

let home: string
let context: ContextAdapterRuntime
let clientId: string

const caller = { kind: 'local-cli' } as const
async function call(name: string, params: unknown): Promise<{ result: unknown }> {
  const method = MCP_HUB_CLIENT_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`No method ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the caller.
  const ctx = { runtime: {}, caller, callerScope: { kind: 'owner' } } as unknown as RpcContext
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command sends the method's parameters.
    result: await runWithActiveRpcCaller(caller, async () => method.handler(params as never, ctx))
  }
}
const grant = (group: HubToolGroup, access: string, more: Record<string, boolean> = {}) =>
  MCP_CLIENTS_HANDLERS['mcp grant']!({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler uses only the client's call.
    client: { call } as unknown as RuntimeClient,
    flags: new Map<string, string | boolean>(
      Object.entries({ client: 'claude', group, access, ...more })
    ),
    cwd: home,
    json: false
  })
const modeOf = (group: HubToolGroup): string | undefined =>
  context.indexDb.grants.find(externalClientPrincipalKey(clientId), group)?.mode
const audited = () => context.indexDb.listAuditLogs(externalClientPrincipalKey(clientId))

const streams = [process.stdin, process.stdout].map(
  (stream) => [stream, Object.getOwnPropertyDescriptor(stream, 'isTTY')] as const
)
const terminal = (is: boolean): void => {
  for (const [stream] of streams) {
    Object.defineProperty(stream, 'isTTY', { value: is, configurable: true })
  }
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  home = await mkdtemp(join(tmpdir(), 'kp-grant-'))
  context = createContextAdapterRuntime({ dbPath: ':memory:', vaultRootDir: join(home, 'v') })
  const { indexDb, approvalQueue } = context
  clientId = indexDb.externalClients.create({
    agent: 'claude',
    label: 'Claude Code',
    transport: 'stdio'
  }).client.id
  seedExternalClientGrants(indexDb.grants, clientId, ['gmail'])
  hub.admin = new HubClientsAdmin({
    store: { indexDb, approvalQueue },
    files: {
      context: { homeDir: home, env: {}, platform: process.platform },
      userDataPath: join(home, 'data')
    },
    launcherFound: true,
    accountsOf: async () => [],
    yieldsOf: async () => ({}),
    httpUrl: () => null
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const [stream, own] of streams) {
    Reflect.deleteProperty(stream, 'isTTY')
    if (own) {
      Object.defineProperty(stream, 'isTTY', own)
    }
  }
  context.indexDb.close()
  await rm(home, { recursive: true, force: true })
})

it("keeps an agent's own shell from widening its access, --yes or not", async () => {
  terminal(false)
  for (const more of [{ yes: false }, { yes: true }]) {
    await expect(grant('gmail', 'auto', more)).rejects.toThrow('interactive terminal')
    await expect(grant('apple-calendar', 'ask', more)).rejects.toThrow('interactive terminal')
  }
  expect(modeOf('gmail')).toBe('ask_on_write')
  expect(modeOf('apple-calendar')).toBeUndefined()
  expect(audited()).toEqual([])
})

it('widens at a terminal, and records who changed what', async () => {
  terminal(true)
  await grant('gmail', 'auto', { yes: true })
  await grant('apple-calendar', 'read', { yes: true })
  expect(modeOf('gmail')).toBe('auto_write')
  expect(modeOf('apple-calendar')).toBe('read')

  // Narrowing needs no terminal and is on record too; setting the same mode again is no change.
  terminal(false)
  await grant('gmail', 'read')
  await grant('gmail', 'read')
  const records = audited()
  expect(records.map(({ purpose }) => purpose)).toEqual(
    [
      'group=gmail | mode=auto_write->read',
      'group=apple-calendar | mode=off->read',
      'group=gmail | mode=ask_on_write->auto_write'
    ].map((change) => `grant_mode_change | caller=local-cli | client=${clientId} | ${change}`)
  )
  expect(records[0]).toMatchObject({
    principalType: 'external_client',
    connectorId: 'gmail',
    callerIsOwner: true
  })
})

it('saves no change it cannot record', async () => {
  vi.spyOn(context.indexDb, 'recordAudit').mockImplementation(() => {
    throw new Error('disk full')
  })
  await expect(grant('gmail', 'read')).rejects.toThrow('disk full')
  expect(modeOf('gmail')).toBe('ask_on_write')
})

// @knotport-isolated-worker -- This suite owns a CLI bundle, its own HOME and real child processes.
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { build } from 'esbuild'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { HUB_CLIENT_TOKEN_ENV } from '../../shared/mcp-hub/hub-defaults'
import { TOKEN_SAMPLES } from '../../shared/security/credential-samples.fixture'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { seedExternalClientGrants } from '../context-adapters/external-client-grants'
import {
  _setContextAdapterRuntimeForTests,
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from '../context-adapters/context-adapter-runtime'
import { installApprovedWriteHost } from '../context-adapters/approved-write-host'
import { installRuntimeApprovedWrites } from '../runtime/approved-write-runtime'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { hubHttpFrontOf } from '../runtime/mcp-hub-runtime'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { CONTEXT_ADAPTER_METHODS } from '../runtime/rpc/methods/context-adapters'
import { MCP_HUB_METHODS } from '../runtime/rpc/methods/mcp-hub'
import { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'

const { searchGmail, saveGmailDraft } = vi.hoisted(() => ({
  searchGmail: vi.fn(),
  saveGmailDraft: vi.fn()
}))
vi.mock('../google/google-api-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  googleApi: async () => ({ email: 'owner@example.com' })
}))
vi.mock('../google/google-gmail-read', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  searchGmail
}))
vi.mock('../google/google-gmail-write', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveGmailDraft
}))

let root: string
let cli: string
let context: ContextAdapterRuntime
let server: KnotportRuntimeRpcServer
let runtime: KnotportRuntimeService
let token: string
let clientId: string

/** An agent that started its `mcp serve` entry, with everything the entry printed. */
async function agent(userDataPath: string) {
  const seen: string[] = []
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, 'mcp', 'serve', '--client', clientId, '--wait-ms', '0'],
    env: {
      HOME: root,
      PATH: '/usr/bin:/bin',
      KNOTPORT_USER_DATA_PATH: userDataPath,
      [HUB_CLIENT_TOKEN_ENV]: token
    },
    stderr: 'pipe'
  })
  const badLines: Error[] = []
  transport.stderr?.on('data', (chunk: Buffer) => seen.push(chunk.toString()))
  const client = new Client({ name: 'fixture-agent', version: '1.0.0' })
  client.onerror = (error) => badLines.push(error)
  await client.connect(transport)
  const deliver = transport.onmessage
  transport.onmessage = (message: JSONRPCMessage) => {
    seen.push(JSON.stringify(message))
    deliver?.(message)
  }
  return { client, badLines, output: () => seen.join('\n') }
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'kp-hub-'))
  vi.stubEnv('HOME', root)
  cli = join(root, 'cli.cjs')
  await build({
    entryPoints: [resolve('src/cli/index.ts')],
    outfile: cli,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron', '*.node'],
    logLevel: 'silent'
  })
  context = createContextAdapterRuntime({
    dbPath: join(root, 'context.sqlite'),
    vaultRootDir: join(root, 'vault'),
    host: {
      gmail: {
        listAccounts: async () => [
          {
            accountId: 'owner@example.com',
            accountLabel: 'owner@example.com',
            status: 'connected'
          }
        ],
        resolve: async () => 'unused',
        disconnect: async () => undefined,
        isCopy: async () => false
      }
    }
  })
  _setContextAdapterRuntimeForTests(context)
  const made = context.indexDb.externalClients.create({
    agent: 'claude',
    label: 'Claude Code',
    transport: 'stdio'
  })
  token = made.token
  clientId = made.client.id
  seedExternalClientGrants(context.indexDb.grants, clientId, ['gmail'])
  runtime = new KnotportRuntimeService()
  installRuntimeApprovedWrites(runtime)
  server = new KnotportRuntimeRpcServer({ runtime, userDataPath: root, methods: MCP_HUB_METHODS })
  await server.start()
}, 120_000)

afterAll(async () => {
  await server?.stop()
  installApprovedWriteHost(null)
  _setContextAdapterRuntimeForTests(null)
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

it('reads, then writes only after the owner approves, and prints no token', async () => {
  const [leaked = ''] = TOKEN_SAMPLES
  searchGmail.mockResolvedValue({ messages: [{ subject: `Key ${leaked}` }] })
  saveGmailDraft.mockResolvedValue({ ref: 'gmail:draft:d1' })
  const { client, badLines, output } = await agent(root)
  try {
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    expect(names).toEqual(expect.arrayContaining(['gmail_search', 'gmail_draft']))
    expect(names.some((name) => name.startsWith('github_'))).toBe(false)

    const read = await client.callTool({ name: 'gmail_search', arguments: { query: 'in:inbox' } })
    expect(read.isError ?? false).toBe(false)
    expect(searchGmail).toHaveBeenCalledOnce()

    const asked = await client.callTool({
      name: 'gmail_draft',
      arguments: { to: ['sam@example.com'], subject: 'Hello', body: 'Hi Sam' }
    })
    expect(asked.structuredContent).toMatchObject({ status: 'waiting_for_owner' })
    expect(saveGmailDraft).not.toHaveBeenCalled()

    const [{ id: approvalId }] = context.approvalQueue.listPendingApprovals()
    expect(asked.structuredContent).toMatchObject({ approvalId })
    expect(context.approvalQueue.getRequest(approvalId)?.botId).toBe(
      externalClientPrincipalKey(clientId)
    )
    await context.approvalQueue.approveWriteRequest({
      requestId: approvalId,
      caller: { isOwner: true }
    })
    const done = await client.callTool({
      name: 'knotport_approval_status',
      arguments: { approvalId }
    })
    expect(JSON.stringify(done.content)).toContain('gmail:draft:d1')
    expect(saveGmailDraft).toHaveBeenCalledOnce()
    expect(saveGmailDraft.mock.calls[0]?.[1]).toMatchObject({ subject: 'Hello', body: 'Hi Sam' })

    expect(badLines).toEqual([])
    expect(output()).toContain('gmail_draft')
    expect(output()).not.toContain(leaked)
    expect(output()).not.toContain(token)
  } finally {
    await client.close()
  }
}, 120_000)

it('serves the same loop over HTTP, approved from the phone, and tells of a declined write', async () => {
  saveGmailDraft.mockReset().mockResolvedValue({ ref: 'gmail:draft:d2' })
  const front = hubHttpFrontOf(runtime)
  const client = new Client({ name: 'fixture-agent', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(await front.start()), {
      requestInit: { headers: { authorization: `Bearer ${token}` } }
    })
  )
  /** The agent's call is still open when the phone answers, so it ends with what happened. */
  const answered = async (subject: string, method: string) => {
    const call = client.callTool({
      name: 'gmail_draft',
      arguments: { to: ['sam@example.com'], subject, body: 'Hi' }
    })
    const [waiting] = await vi.waitFor(() => {
      const pending = context.approvalQueue.listPendingApprovals()
      expect(pending).toHaveLength(1)
      return pending
    })
    const answer = await new RpcDispatcher({ runtime, methods: CONTEXT_ADAPTER_METHODS }).dispatch(
      { id: 'answer', authToken: '', method, params: { requestId: waiting.id } },
      {
        pairedDeviceId: 'phone-1',
        callerScope: { kind: 'mobile' },
        caller: { kind: 'paired-device', deviceId: 'phone-1' }
      }
    )
    expect(answer).toMatchObject({ ok: true })
    return call
  }
  try {
    const done = await answered('One', 'contextAdapters.approveWriteRequest')
    expect(JSON.stringify(done.content)).toContain('gmail:draft:d2')
    const declined = await answered('Two', 'contextAdapters.rejectWriteRequest')
    expect(declined.isError).toBe(true)
    expect(saveGmailDraft).toHaveBeenCalledOnce()
  } finally {
    await client.close()
    front.close()
  }
}, 120_000)

it('starts with no tools while Knotport is closed, and says so on stderr alone', async () => {
  const closed = join(root, 'closed')
  await mkdir(closed)
  const { client, badLines, output } = await agent(closed)
  try {
    expect((await client.listTools()).tools).toEqual([])
    const answer = await client.callTool({ name: 'gmail_search', arguments: { query: 'x' } })
    expect(answer.isError).toBe(true)
    expect(JSON.stringify(answer.content)).toContain("Knotport isn't running")
    expect(badLines).toEqual([])
    expect(output()).toContain('knotport mcp serve:')
    expect(output()).not.toContain(token)
  } finally {
    await client.close()
  }
}, 60_000)

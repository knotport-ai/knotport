import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import type { DiscoveredMcpAnswer } from '../../../../shared/connections/connection-views'
import { externalClientPrincipalKey } from '../../../context-adapters/connector-grant-store'
import {
  _setContextAdapterRuntimeForTests,
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from '../../../context-adapters/context-adapter-runtime'
import { initKnotportProfilePaths } from '../../../knotport-profiles/profile-storage-paths'
import { hostMcpServers } from '../../connections-runtime'
import type { RpcContext } from '../core'
import { ACCOUNT_USAGE_METHODS, BOT_IDENTITY_METHODS } from './connections'
import { MCP_HUB_DISCOVERED_METHODS } from './mcp-hub-discovered'

const FILES = {
  '.claude.json': JSON.stringify({
    claudeAiMcpEverConnected: ['claude.ai Gmail'],
    mcpServers: {
      weather: {
        command: 'npx',
        args: ['-y', '@example/weather', '--key', 'arg-s3cret'],
        env: { KEY: 'env-s3cret' }
      },
      docs: {
        type: 'http',
        url: 'https://docs.example.com/mcp?token=url-s3cret',
        headers: { Authorization: 'Bearer header-s3cret' }
      },
      knotport: { command: 'knotport', args: ['mcp', 'serve', '--client', 'ext_1'] }
    }
  }),
  '.codex/config.toml': '[mcp_servers.search]\ncommand = "search-mcp"\nargs = ["--fast"]\n',
  '.cursor/mcp.json': '{"mcpServers":{"weather":{"command":"npx","args":["-y","@example/other"]}}}'
}
const METHODS = [...MCP_HUB_DISCOVERED_METHODS, ...ACCOUNT_USAGE_METHODS, ...BOT_IDENTITY_METHODS]
const WINDOW: Partial<RpcContext> = { caller: { kind: 'desktop' } }
const PHONE: Partial<RpcContext> = {
  pairedDeviceId: 'phone-1',
  callerScope: { kind: 'mobile' },
  caller: { kind: 'paired-device', deviceId: 'phone-1' }
}

type TestBot = {
  id: string
  name: string
  folder: string
  hostMcpServers?: boolean
  allowedMcpServers?: string[]
  blockedMcpServers?: string[]
}
let home: string
let context: ContextAdapterRuntime
let bot: TestBot

const runtime = {
  bots: {
    list: () => [bot],
    update: async (_id: string, change: (bot: TestBot) => Partial<TestBot>) => {
      bot = { ...bot, ...change(bot) }
      return bot
    }
  },
  requireStore: () => ({ getRepos: () => [], getFolderWorkspaces: () => [] }),
  listManagedWorktrees: async () => ({ worktrees: [] }),
  notifyMcpServersChanged: () => {}
}

async function call<Answer>(name: string, params: unknown, caller = WINDOW): Promise<Answer> {
  const method = METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`No method ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runtime stands in for the members these reads use.
  const full = { runtime, ...caller } as unknown as RpcContext
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each case names the answer of the method it calls.
  return (await method.handler(params as never, full)) as Answer
}
const list = () => call<DiscoveredMcpAnswer>('mcpHub.discovered.list', {})
const hashes = () =>
  Promise.all(
    Object.keys(FILES).map(async (file) =>
      createHash('sha256')
        .update(await readFile(join(home, file)))
        .digest('hex')
    )
  )
async function keyOf(name: string, agent: string): Promise<string> {
  const { servers } = await list()
  return servers.find((row) => row.name === name && row.agents.includes(agent))?.key ?? ''
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'kp-found-'))
  for (const [name, value] of Object.entries({
    HOME: home,
    CODEX_HOME: '',
    CLAUDE_CONFIG_DIR: '',
    CURSOR_CONFIG_DIR: ''
  })) {
    vi.stubEnv(name, value)
  }
  for (const [file, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(home, file)), { recursive: true })
    await writeFile(join(home, file), text)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these two are asked for.
  setAppEnvironment({ getPath: () => join(home, 'data'), isPackaged: () => false } as never)
  initKnotportProfilePaths()
  context = createContextAdapterRuntime({ dbPath: ':memory:', vaultRootDir: join(home, 'v') })
  _setContextAdapterRuntimeForTests(context)
  bot = { id: 'inbox', name: 'Inbox Bot', folder: 'inbox' }
})
afterEach(async () => {
  _setContextAdapterRuntimeForTests(null)
  vi.unstubAllEnvs()
  await rm(home, { recursive: true, force: true })
})

describe("the agents' own servers", () => {
  it('lists each with the agents that have it, without a key or an entry of Knotport', async () => {
    const answer = await list()
    expect(answer.servers.map(({ name, detail, agents }) => [name, detail, agents])).toEqual(
      expect.arrayContaining([
        ['weather', 'npx @example/weather', ['claude']],
        ['weather', 'npx @example/other', ['cursor']],
        ['docs', 'https://docs.example.com', ['claude']],
        ['search', 'search-mcp', ['codex']]
      ])
    )
    expect(answer.servers).toHaveLength(4)
    expect(answer.claudeCloud).toEqual(['claude.ai Gmail'])
    expect(answer.unreadable).toEqual([])
    expect(JSON.stringify(answer)).not.toContain('s3cret')
  })

  it("names an agent whose file doesn't parse and still lists the others", async () => {
    await writeFile(join(home, '.cursor/mcp.json'), '{ nope')
    const answer = await list()
    expect(answer.unreadable).toEqual(['cursor'])
    expect(answer.servers).toHaveLength(3)
  })

  it('shares with an attached agent and stops, leaving every file as it was', async () => {
    const { client } = context.indexDb.externalClients.create({
      agent: 'codex',
      label: 'Codex',
      transport: 'stdio'
    })
    const grant = () =>
      context.indexDb.grants.find(externalClientPrincipalKey(client.id), 'host_mcp')
    const before = await hashes()
    const target = { kind: 'client', id: client.id }
    const shared = await call<DiscoveredMcpAnswer>('mcpHub.discovered.share', {
      key: await keyOf('weather', 'claude'),
      target,
      on: true
    })
    const row = shared.servers.find(({ detail }) => detail === 'npx @example/weather')
    expect(row?.targets.find(({ id }) => id === client.id)?.shared).toBe(true)
    expect((await hostMcpServers()).map(({ name }) => name)).toEqual(['weather'])
    expect(grant()).toMatchObject({ mode: 'ask_on_write', scope: { mcpServers: ['weather'] } })
    expect(await hashes()).toEqual(before)

    await call('mcpHub.discovered.share', {
      key: await keyOf('weather', 'claude'),
      target,
      on: false
    })
    expect(grant()).toMatchObject({ mode: 'off', scope: { mcpServers: [] } })
    expect(await hostMcpServers()).toHaveLength(1)
    expect(await hashes()).toEqual(before)
  })

  it('shares with a bot and stops', async () => {
    const before = await hashes()
    const share = async (on: boolean) =>
      call('mcpHub.discovered.share', {
        key: await keyOf('search', 'codex'),
        target: { kind: 'bot', id: 'inbox' },
        on
      })
    await share(true)
    expect(bot.allowedMcpServers).toEqual(['search'])
    await share(false)
    expect(bot.allowedMcpServers).toBeUndefined()
    expect(await hashes()).toEqual(before)
  })

  it('shares with every bot from any one of them, and stops for that one alone', async () => {
    bot = { ...bot, hostMcpServers: true }
    const share = async (on: boolean) =>
      call('mcpHub.discovered.share', {
        key: await keyOf('search', 'codex'),
        target: { kind: 'bot', id: 'inbox' },
        on
      })
    await share(true)
    expect((await hostMcpServers()).map(({ name }) => name)).toEqual(['search'])
    expect(bot.allowedMcpServers).toBeUndefined()
    await share(false)
    expect(bot).toMatchObject({ hostMcpServers: true, blockedMcpServers: ['search'] })
    expect((await hostMcpServers()).map(({ name }) => name)).toEqual(['search'])
  })

  it('refuses an agent that has its own of that name', async () => {
    const { client } = context.indexDb.externalClients.create({
      agent: 'cursor',
      label: 'Cursor',
      transport: 'stdio'
    })
    await expect(
      call('mcpHub.discovered.share', {
        key: await keyOf('weather', 'claude'),
        target: { kind: 'client', id: client.id },
        on: true
      })
    ).rejects.toThrow('already has its own')
    expect(await hostMcpServers()).toEqual([])
  })
})

describe('who may read the page', () => {
  it("lets the owner's phone see use and identities, but not the agents' files", async () => {
    expect(await call('contextAdapters.listAccountUsage', {}, PHONE)).toHaveProperty('accounts')
    expect(await call('bots.identities.list', {}, PHONE)).toEqual({
      bots: [{ botId: 'inbox', name: 'Inbox Bot', identities: [] }]
    })
    await expect(call('mcpHub.discovered.list', {}, PHONE)).rejects.toThrow()
  })

  it('answers no agent', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the kind.
    const agent: Partial<RpcContext> = { caller: { kind: 'agent-session' } as never }
    for (const { name } of METHODS) {
      await expect(call(name, {}, agent), name).rejects.toThrow('owner')
    }
  })
})

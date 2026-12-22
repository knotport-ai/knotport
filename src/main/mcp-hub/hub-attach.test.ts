import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAppleSource } from '../../shared/bots/apple-events'
import { HUB_TOOL_GROUPS, type HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import type { ContextApprovalQueue } from '../context-adapters/context-approval-queue'
import type { ContextIndexDb } from '../context-adapters/context-index-db'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { createContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import type { McpConfigAgent } from '../mcp-servers/agent-configs/agent-mcp-config-locations'
import * as publishing from '../mcp-servers/agent-configs/agent-config-publish'
import { HubAttach, type HubAttachRequest } from './hub-attach'
import { HubClientsAdmin } from './hub-clients-admin'
import { liveHubYields } from './hub-collision-scan'

const APPLE_GROUPS = HUB_TOOL_GROUPS.filter(isAppleSource)
const GROUPS: HubToolGroup[] = [
  'gmail',
  'github',
  'linear',
  ...APPLE_GROUPS,
  'knotport_chat',
  'host_mcp'
]
const LAUNCHER = '/opt/knotport/bin/knotport'
const URL_OF_HUB = 'http://127.0.0.1:41999/mcp'

const CLAUDE = `{
  // kept by hand
  "numStartups": 12,
  "claudeAiMcpEverConnected": ["claude.ai Gmail"],
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer \${GITHUB_TOKEN}" }
    },
    "weather": { "command": "weather-mcp", "args": [] }
  },
  "projects": {
    "/work/app": { "mcpServers": {}, "history": ["one"] }
  }
}
`
const CODEX = `# my settings
model = "gpt-5"

[mcp_servers.docs]
command = "docs-mcp"
args = ["--fast"]

[projects."/work/app"]
trust_level = "trusted"


`
const CURSOR = `{\n\t"mcpServers": {\n\t\t"linear": {"url": "https://mcp.linear.app/mcp"}\n\t}\n}`

let home: string
let db: ContextIndexDb
let attach: HubAttach
let admin: HubClientsAdmin

const FILES: Partial<Record<McpConfigAgent, string>> = {
  claude: '.claude.json',
  codex: '.codex/config.toml',
  cursor: '.cursor/mcp.json'
}
const pathOf = (agent: McpConfigAgent): string => join(home, FILES[agent] ?? agent)
const read = (agent: McpConfigAgent): Promise<string> => readFile(pathOf(agent), 'utf8')
async function put(agent: McpConfigAgent, text: string): Promise<void> {
  await mkdir(dirname(pathOf(agent)), { recursive: true })
  await writeFile(pathOf(agent), text)
}
const run = (agent: McpConfigAgent, more: Partial<HubAttachRequest> = {}) =>
  attach.attach({ agent, transport: 'stdio', ...more })
const tokenIn = (text: string): string => /kp_mcp_v1\.[\w.-]+/.exec(text)?.[0] ?? ''

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'kp-attach-'))
  for (const [name, value] of Object.entries({
    HOME: home,
    CODEX_HOME: '',
    CLAUDE_CONFIG_DIR: '',
    CURSOR_CONFIG_DIR: ''
  })) {
    vi.stubEnv(name, value)
  }
  const context = createContextAdapterRuntime({ dbPath: ':memory:', vaultRootDir: join(home, 'v') })
  db = context.indexDb
  const config = { homeDir: home, env: process.env, platform: process.platform }
  attach = new HubAttach({
    store: context,
    context: config,
    userDataPath: join(home, 'data'),
    launcher: LAUNCHER,
    hubUrl: async () => URL_OF_HUB,
    availableGroups: async () => GROUPS
  })
  admin = new HubClientsAdmin({
    store: { indexDb: db, approvalQueue: context.approvalQueue satisfies ContextApprovalQueue },
    files: { context: config, userDataPath: join(home, 'data') },
    launcherFound: true,
    accountsOf: async () => [{ id: 'owner@example.com', argument: 'owner@example.com' }],
    yieldsOf: (client) => liveHubYields(client, config, null),
    httpUrl: () => URL_OF_HUB
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  db.close()
  await rm(home, { recursive: true, force: true })
})

describe('attaching an agent', () => {
  it.each([
    ['claude', CLAUDE],
    ['codex', CODEX],
    ['codex', 'model = "gpt-5"'],
    ['cursor', CURSOR]
  ] as const)('adds one entry to %s and takes back exactly that', async (agent, original) => {
    await put(agent, original)
    const done = await run(agent)
    const after = await read(agent)
    expect(done).toMatchObject({ status: 'attached', entryName: 'knotport', file: pathOf(agent) })
    expect(JSON.stringify(done)).not.toContain(tokenIn(after))
    expect(db.externalClients.authenticate(tokenIn(after))?.id).toBe(done.clientId)

    // Nothing the user wrote is gone or moved: the entry is one run of new text.
    const start = [...after].findIndex((char, index) => char !== original[index])
    const added = after.length - original.trimEnd().length
    expect(after.startsWith(original.slice(0, start))).toBe(true)
    expect(added).toBeGreaterThan(0)
    expect(await readFile(`${pathOf(agent)}.bak`, 'utf8')).toBe(original)

    expect((await run(agent)).status).toBe('already_attached')
    expect(await read(agent)).toBe(after)
    expect(db.externalClients.list()).toHaveLength(1)

    expect(await admin.detach(agent, {})).toMatchObject({ entry: 'removed', keptGrants: false })
    expect(await read(agent)).toBe(original)
    expect(db.externalClients.authenticate(tokenIn(after))).toBeNull()
    expect(db.grants.list(externalClientPrincipalKey(done.clientId ?? ''))).toEqual([])
  })

  it.each(['claude', 'codex', 'cursor'] as const)(
    'makes %s a file when it has none, and takes it away again',
    async (agent) => {
      await run(agent)
      expect((await stat(pathOf(agent))).mode & 0o077).toBe(0)
      await admin.detach(agent, {})
      await expect(read(agent)).rejects.toThrow()
    }
  )

  it('leaves the services an agent already reaches to the agent', async () => {
    await put('claude', CLAUDE)
    const { clientId = '', skipped, offered } = await run('claude')
    expect(skipped).toEqual([
      { group: 'gmail', to: { kind: 'claude-cloud', name: 'claude.ai Gmail' } },
      { group: 'github', to: { kind: 'local-mcp', name: 'github' } }
    ])
    // This Mac's Apple data and the host's other servers start off, so attaching doesn't claim to offer them.
    expect(offered).toEqual(['linear', 'knotport_chat'])
    const key = externalClientPrincipalKey(clientId)
    expect(db.grants.find(key, 'github')).toMatchObject({
      mode: 'off',
      scope: { yieldedTo: 'github' }
    })
    expect(db.grants.find(key, 'linear')?.mode).toBe('ask_on_write')
    expect(db.grants.find(key, 'host_mcp')?.mode).toBe('off')

    await expect(admin.setGrant(clientId, 'github', { mode: 'read' })).rejects.toThrow('mcp manage')
    const managed = await admin.setManaged(clientId, 'github', true)
    expect(managed.groups.find(({ group }) => group === 'github')).toMatchObject({
      mode: 'ask_on_write',
      own: { managed: true }
    })
    await admin.setManaged(clientId, 'github', false)
    expect(db.grants.find(key, 'github')?.mode).toBe('off')
    expect(
      JSON.parse(await read('claude').then((text) => text.replace(/\/\/.*/, '')))
    ).toMatchObject({
      mcpServers: { github: { type: 'http' }, weather: { command: 'weather-mcp' } }
    })
  })

  it.each(APPLE_GROUPS)('leaves %s off until the owner turns it on', async (source) => {
    const modeOf = (clientId = '') =>
      db.grants.find(externalClientPrincipalKey(clientId), source)?.mode
    const first = await run('codex')
    expect(first.offered).not.toContain(source)
    expect(modeOf(first.clientId)).toBe('off')

    // An access the owner gave ends with the attachment, unless they keep it.
    await admin.setGrant('codex', source, { mode: 'read' })
    await admin.detach('codex', {})
    const again = await run('codex')
    expect(again.offered).not.toContain(source)
    expect(modeOf(again.clientId)).toBe('off')

    // Kept access shows in the plan, which names a client only while it is attached.
    await admin.setGrant('codex', source, { mode: 'read' })
    expect((await run('codex', { dryRun: true, rotate: true })).clientId).toBe(again.clientId)
    await admin.detach('codex', { keepGrants: true })
    const plan = await run('codex', { dryRun: true })
    expect(plan.offered).toContain(source)
    expect(plan.clientId).toBeUndefined()
  })

  it("serves an Apple group in place of the agent's own server, still off", async () => {
    await put('cursor', '{ "mcpServers": { "apple-calendar": { "command": "cal" } } }')
    const { clientId = '', offered, skipped } = await run('cursor', { manage: ['apple-calendar'] })
    expect([...offered, ...skipped.map(({ group }) => group)]).not.toContain('apple-calendar')
    const key = externalClientPrincipalKey(clientId)
    expect(db.grants.find(key, 'apple-calendar')?.mode).toBe('off')
    await admin.setManaged(clientId, 'apple-calendar', false)
    await admin.setManaged(clientId, 'apple-calendar', true)
    expect(db.grants.find(key, 'apple-calendar')?.mode).toBe('off')
  })

  it("never touches a server of the user's that has Knotport's name", async () => {
    const own = `{ "mcpServers": { "knotport": { "command": "my-own" } } }\n`
    await put('cursor', own)
    const { entryName } = await run('cursor')
    expect(entryName).toMatch(/^knotport-data-[0-9a-f]{6}$/)
    expect(JSON.parse(await read('cursor')).mcpServers.knotport).toEqual({ command: 'my-own' })
    await admin.detach('cursor', {})
    expect(await read('cursor')).toBe(own)
  })

  it('changes nothing for a plan, a file it cannot read, or one that keeps changing', async () => {
    await put('claude', CLAUDE)
    const plan = await run('claude', { dryRun: true })
    expect(plan).toMatchObject({
      status: 'planned',
      entry: {
        command: LAUNCHER,
        args: ['mcp', 'serve', '--client', 'ext_…'],
        env: { KNOTPORT_MCP_CLIENT_TOKEN: 'kp_mcp_v1.…' }
      }
    })
    expect(await read('claude')).toBe(CLAUDE)

    await put('cursor', '{ "mcpServers": ')
    await expect(run('cursor')).rejects.toThrow("can't be read as JSON")
    expect(await read('cursor')).toBe('{ "mcpServers": ')

    vi.spyOn(publishing, 'publishAgentConfig').mockResolvedValue(false)
    await expect(run('claude')).rejects.toThrow('kept changing')
    expect(await read('claude')).toBe(CLAUDE)
    expect(db.externalClients.list()).toEqual([])
    expect(db.grants.listByPrincipalType('external_client')).toEqual([])
  })

  it.each(['setToken', 'setEntry', 'setYields'] as const)(
    'leaves the file and its records alone when %s fails',
    async (step) => {
      await put('claude', CLAUDE)
      vi.spyOn(db.externalClients, step).mockImplementationOnce(() => {
        throw new Error('disk full')
      })
      await expect(run('claude')).rejects.toThrow('disk full')
      expect(await read('claude')).toBe(CLAUDE)
      expect(db.externalClients.list()).toEqual([])
      expect(db.grants.listByPrincipalType('external_client')).toEqual([])

      const { clientId } = await run('claude')
      const attached = await read('claude')
      vi.spyOn(db.externalClients, step).mockImplementationOnce(() => {
        throw new Error('disk full')
      })
      await expect(run('claude', { rotate: true })).rejects.toThrow('disk full')
      expect(await read('claude')).toBe(attached)
      expect(db.externalClients.authenticate(tokenIn(attached))?.id).toBe(clientId)
    }
  )

  it('keeps the old token working when a new one cannot be written', async () => {
    await put('claude', CLAUDE)
    const { clientId = '' } = await run('claude')
    const attached = await read('claude')
    const before = db.externalClients.get(clientId)
    vi.spyOn(publishing, 'publishAgentConfig').mockRejectedValueOnce(new Error('disk full'))
    await expect(run('claude', { rotate: true, label: 'Other' })).rejects.toThrow('disk full')
    expect(await read('claude')).toBe(attached)
    expect(db.externalClients.authenticate(tokenIn(attached))?.id).toBe(clientId)
    expect(db.externalClients.get(clientId)).toEqual(before)

    await admin.detach('claude', { keepGrants: true })
    vi.spyOn(publishing, 'publishAgentConfig').mockRejectedValueOnce(new Error('disk full'))
    await expect(run('claude')).rejects.toThrow('disk full')
    expect(db.externalClients.list()).toEqual([])
  })

  it('knows the token before the file holds it', async () => {
    await put('claude', CLAUDE)
    const real = publishing.publishAgentConfig
    const known: (string | undefined)[] = []
    vi.spyOn(publishing, 'publishAgentConfig').mockImplementationOnce(
      async (path, next, ...rest) => {
        known.push(db.externalClients.authenticate(tokenIn(next ?? ''))?.id)
        return real(path, next, ...rest)
      }
    )
    const { clientId } = await run('claude')
    expect(known).toEqual([clientId])
  })

  it('keeps a save that lands between its read and its write', async () => {
    await put('cursor', CURSOR)
    const real = publishing.publishAgentConfig
    vi.spyOn(publishing, 'publishAgentConfig').mockImplementationOnce(async (path, ...rest) => {
      await writeFile(path, CURSOR.replace('linear', 'mine'))
      return real(path, ...rest)
    })
    await run('cursor')
    expect(Object.keys(JSON.parse(await read('cursor')).mcpServers)).toEqual(['mine', 'knotport'])
  })

  it('leaves an entry the user edited, and still ends its access', async () => {
    await put('cursor', CURSOR)
    await run('cursor')
    const edited = (await read('cursor')).replace('"serve"', '"serve", "--verbose"')
    await put('cursor', edited)
    await expect(run('cursor')).rejects.toThrow('You changed')
    expect((await admin.detach('cursor', {})).entry).toBe('edited')
    expect(await read('cursor')).toBe(edited)
    expect(db.externalClients.authenticate(tokenIn(edited))).toBeNull()
    expect((await admin.detach('cursor', { force: true })).entry).toBe('removed')
    expect(await read('cursor')).toBe(CURSOR)
  })

  it('rotates a token in place, and gives kept grants back on the next attach', async () => {
    await put('claude', CLAUDE)
    const { clientId = '' } = await run('claude')
    await admin.setGrant(clientId, 'linear', { mode: 'read' })
    const before = tokenIn(await read('claude'))
    expect((await run('claude', { rotate: true })).status).toBe('rotated')
    const next = tokenIn(await read('claude'))
    expect(next).not.toBe(before)
    expect(db.externalClients.authenticate(before)).toBeNull()
    expect(db.externalClients.authenticate(next)?.id).toBe(clientId)

    await admin.detach('claude', { keepGrants: true })
    expect((await run('claude')).clientId).toBe(clientId)
    expect(db.grants.find(externalClientPrincipalKey(clientId), 'linear')?.mode).toBe('read')
  })

  it.each([
    ['claude', { type: 'http', url: URL_OF_HUB }],
    ['cursor', { url: URL_OF_HUB }],
    ['codex', { url: URL_OF_HUB }]
  ] as const)('gives %s an address when asked to', async (agent, entry) => {
    expect((await run(agent, { transport: 'http' })).entry).toMatchObject(entry)
    expect(await read(agent)).toContain(`Bearer ${tokenIn(await read(agent))}`)
    expect((await run(agent, { transport: 'http' })).status).toBe('already_attached')
  })

  it("puts a project's entry in the project's own file, only when asked", async () => {
    const projectPath = join(home, 'repo')
    await mkdir(projectPath)
    expect((await run('claude', { projectPath })).file).toBe(join(projectPath, '.mcp.json'))
    await expect(run('amp', { projectPath })).rejects.toThrow('no MCP file for one project')
  })
})

describe("the owner's choices", () => {
  it('names an agent, and shows its entry with the token left out', async () => {
    await run('codex')
    const view = await admin.rename('codex', 'Codex at work')
    expect(view.label).toBe('Codex at work')
    const shown = await attach.entryOf(admin.find('codex'))
    expect(shown).toMatchObject({ file: pathOf('codex'), entryName: 'knotport' })
    expect(JSON.stringify(shown)).toContain('kp_mcp_v1.…')
    expect(JSON.stringify(shown)).not.toContain(tokenIn(await read('codex')))
  })

  it('refuses what a grant cannot mean', async () => {
    const { clientId = '' } = await run('codex')
    const set = (group: HubToolGroup, change: Parameters<typeof admin.setGrant>[2]) =>
      admin.setGrant(clientId, group, change)
    await expect(set('github', { mode: 'auto_write' })).rejects.toThrow('allowlist')
    await expect(set('github', { mode: 'read', allowedRepos: ['nope'] })).rejects.toThrow(
      'owner/name'
    )
    await expect(set('gmail', { mode: 'read', accounts: ['x@example.com'] })).rejects.toThrow(
      "isn't signed in"
    )
    await expect(set('slack', { mode: 'read' })).rejects.toThrow('yet')
    const view = await set('github', { mode: 'auto_write', allowedRepos: ['owner/repo'] })
    expect(view.groups.find(({ group }) => group === 'github')).toMatchObject({
      mode: 'auto_write',
      isDefault: false,
      allowedRepos: ['owner/repo']
    })
  })

  it('says what is wrong with an attached agent, without its token', async () => {
    await run('codex')
    expect((await admin.doctor()).every(({ ok }) => ok)).toBe(true)
    const token = tokenIn(await read('codex'))
    await put('codex', 'model = "gpt-5"\n')
    const checks = await admin.doctor('codex')
    expect(checks.find(({ ok }) => !ok)?.detail).toContain('knotport mcp attach codex')
    expect(JSON.stringify(checks)).not.toContain(token)
  })
})

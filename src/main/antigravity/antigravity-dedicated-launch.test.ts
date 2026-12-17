import { getEventListeners } from 'node:events'
import { watchAcpStoreAccount } from '../acp/session/start/acp-spawn-storage'
import { mkdir, writeFile, mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as providerOwnership from '../provider-process/provider-ownership-journal'
import { expect, it, vi } from 'vitest'
import { ACP_PROTOCOL_VERSION } from '../acp/generated/acp-protocol.generated'
import { createAcpAgentConnection } from '../acp/process/acp-agent-connection'
import { AcpStructuredSessionAdapter } from '../acp/session/acp-structured-session-adapter'
import { confirmAcpLaunchPermission } from '../acp/launch/acp-launch-permission-modes'
import type { AcpStructuredLaunch } from '../acp/launch/acp-structured-launch-resolution'
import { ANTIGRAVITY_LAUNCH_SPEC } from './antigravity-acp-launch-spec'
import { AGY_SKIP_PERMISSIONS_FLAG } from './antigravity-host-acp'
import { antigravitySessionSlot, deleteAntigravitySessionSlot } from './antigravity-session-store'
import { hasConversation } from './antigravity-session-migration'
import * as loginStore from './agy-login-store-snapshot'
import { AGY_HOST_SELECTION } from './agy-account-selection'

// A real stdio process with scripted ACP replies. Record arguments from the child side.
const server = `
const args = process.argv.slice(1)
const folder = args[args.indexOf('--gemini-dir') + 1]
require('node:fs').writeFileSync(require('node:path').join(folder,'argv.json'),JSON.stringify(args))
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {id,method} = JSON.parse(line)
  if (id === undefined) return
  const result = method === 'initialize' ? {protocolVersion:${ACP_PROTOCOL_VERSION},agentCapabilities:{sessionCapabilities:{resume:{}}}}
    : method === 'session/new' ? {sessionId:'native-' + process.pid}
    : {configOptions:[{id:'mode',name:'Mode',category:'mode',type:'select',currentValue:'default',options:[]}]}
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
})
`
const spec = {
  ...ANTIGRAVITY_LAUNCH_SPEC,
  privateTempDirectory: undefined,
  observeChildSessions: undefined,
  account: { ...ANTIGRAVITY_LAUNCH_SPEC.account, prepare: undefined },
  launchAccount: {
    ...ANTIGRAVITY_LAUNCH_SPEC.launchAccount,
    atLaunch: async () => '',
    current: () => '',
    target: () => '',
    spawned: undefined
  },
  onAuthObserved: undefined,
  captureAuthSnapshot: undefined
}
function launch(home: string, fullAccess: boolean): AcpStructuredLaunch {
  return {
    spec,
    command: 'agy',
    prefixArgs: [],
    args: spec.args({ fullAccess, pluginDirs: [] }),
    cwd: home,
    fullAccess,
    env: { HOME: home, USERPROFILE: home },
    envToDelete: [],
    resume: null,
    sandbox: { actsFor: 'owner' }
  }
}
const identity = (sessionId: string) => ({
  sessionId,
  agent: 'antigravity' as const,
  workspaceId: 'workspace',
  hostId: 'local',
  providerHandle: null
})

it('opens concurrent dedicated children and reacquires only the changed chat in both directions', async () => {
  const home = await mkdtemp(join(tmpdir(), 'agy-dedicated-'))
  vi.stubEnv('SSH_TTY', 'fixture')
  const loginHome = vi.spyOn(loginStore, 'agyLoginHome').mockReturnValue(home)
  AGY_HOST_SELECTION.note({ selectedAccountId: null, accounts: [] })
  const token = join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  const writeLogin = async (id: string) =>
    writeFile(
      token,
      JSON.stringify({
        auth_method: 'oauth-personal',
        token: { access_token: 'fixture', refresh_token: id, expiry: '2099-01-01T00:00:00Z' }
      }),
      { mode: 0o600 }
    )
  // Use the built-in Node supervisor so the fixture needs no native desktop executable.
  const ownership = vi.spyOn(providerOwnership, 'providerOwnershipBootId').mockReturnValue(null)
  const children: ReturnType<typeof createAcpAgentConnection>[] = []
  const argv = async (sessionId: string) =>
    JSON.parse(
      await readFile(join(antigravitySessionSlot(home, sessionId).gemini, 'argv.json'), 'utf8')
    )
  const adapter = new AcpStructuredSessionAdapter({
    spec,
    dataDirectory: home,
    resolveLaunch: async (req) => ({
      ...launch(home, req.permissionMode === 'full-access'),
      resume:
        req.identity.sessionId === 'ask'
          ? { sessionId: 'prior', key: 'prior', lossKeys: [], mayBeUnsaved: async () => false }
          : null
    }),
    readLaunch: async () => launch(home, false),
    readProcessStartTime: async () => 1,
    connect: (spawn, options) => {
      const child = createAcpAgentConnection(
        { ...spawn, command: process.execPath, args: ['-e', server, '--', ...spawn.args] },
        options
      )
      children.push(child)
      return child
    }
  })
  const start = async (sessionId: string, permissionMode: 'ask' | 'full-access') => {
    const acquired = await adapter.acquire({
      identity: identity(sessionId),
      fence: 1,
      spawnToken: 'fixture',
      permissionMode,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the scripted provider produces no journal events.
      events: { tryAppendTransition: () => ({ accepted: true }) } as never
    })
    await adapter.open({
      sessionId,
      fence: 1,
      acquisitionGeneration: acquired.acquisitionGeneration,
      signal: new AbortController().signal
    })
    expect(adapter.runningPermissionMode(sessionId)).toBe(permissionMode)
    return acquired.process.pid
  }
  try {
    const source = join(home, '.gemini', 'antigravity-cli', 'conversations')
    await mkdir(source, { recursive: true })
    await writeFile(join(source, 'prior.db'), 'previous')
    await writeLogin('initial')
    expect(spec).not.toHaveProperty('sharedServer')
    expect(spec).not.toHaveProperty('sharedToolProcess')
    const [askPid, fullPid] = await Promise.all([start('ask', 'ask'), start('full', 'full-access')])
    expect(askPid).not.toBe(fullPid)
    expect(children).toHaveLength(2)
    const ask = children.find((child) => child.pid === askPid)!
    const full = children.find((child) => child.pid === fullPid)!
    const { args, store } = antigravitySessionSlot(home, 'ask')
    expect(await hasConversation(store, 'prior')).toBe(true)
    await writeFile(join(store, 'conversations', 'prior.db'), 'continued')
    expect(await argv('ask')).toEqual(['acp', ...args])
    expect(await argv('full')).toEqual([
      'acp',
      AGY_SKIP_PERMISSIONS_FLAG,
      ...antigravitySessionSlot(home, 'full').args
    ])
    expect(adapter.permissionModeRequiresAcquisition('ask', 'full-access')).toBe(true)
    await start('ask', 'full-access')
    expect(ask.exited).toBe(true)
    expect(await argv('ask')).toEqual(['acp', AGY_SKIP_PERMISSIONS_FLAG, ...args])
    expect(adapter.permissionModeRequiresAcquisition('ask', 'ask')).toBe(true)
    await start('ask', 'ask')
    expect(children[2]?.exited).toBe(true)
    expect(await argv('ask')).toEqual(['acp', ...args])
    expect(full.exited).toBe(false)
    expect(await readFile(join(store, 'conversations', 'prior.db'), 'utf8')).toBe('continued')
    expect(adapter.launchAccountKey('full')).toBe('')
    // No settings page or quota subscriber is following this file.
    await writeLogin('external-change')
    await vi.waitFor(() => expect(adapter.launchAccountKey('full')).not.toBe(''), { timeout: 5000 })
    const tokenIn = (id: string) =>
      join(antigravitySessionSlot(home, id).store, 'antigravity-oauth-token')
    await adapter.closeSession('ask')
    await expect(readFile(tokenIn('ask'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(tokenIn('full'), 'utf8')).toContain('initial')
    await adapter.closeAll()
    await expect(readFile(tokenIn('full'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    loginHome.mockRestore()
    vi.unstubAllEnvs()
    ownership.mockRestore()
    await adapter.closeAll()
    await Promise.all(['ask', 'full'].map((id) => deleteAntigravitySessionSlot(home, id)))
    await rm(home, { recursive: true, force: true })
  }
})

it('requires verified authority and a real process flag for a launch grant', () => {
  const acquire = {
    identity: identity('chat'),
    fence: 1,
    spawnToken: 'fixture',
    permissionMode: 'full-access' as const
  }
  for (const sandbox of [
    undefined,
    { actsFor: 'non_owner' as const },
    { actsFor: 'owner' as const, tainted: true },
    { actsFor: 'owner' as const, profile: 'read-only' as const },
    { actsFor: 'owner' as const, profile: 'confined-chat' as const }
  ]) {
    const safe = confirmAcpLaunchPermission({ ...launch(tmpdir(), true), sandbox }, acquire)
    expect(safe.launch.args).toEqual(['acp'])
    expect(safe.launch.fullAccess).toBe(false)
    expect(safe.run.permissionMode).toBe('ask')
  }
  expect(
    confirmAcpLaunchPermission({ ...launch(tmpdir(), true), args: ['acp'] }, acquire).launch
      .fullAccess
  ).toBe(false)
  expect(spec.permissionModeConfig.values).toEqual({
    ask: 'default',
    'full-access': 'default',
    'accept-edits': 'accept-edits',
    auto: 'auto'
  })
})

it('rejects a login change during subscription and releases both observers', async () => {
  const account = launch(tmpdir(), false)
  const release = vi.fn()
  const unsubscribe = vi.fn()
  let revision = 0
  account.spec = {
    ...spec,
    launchAccount: {
      ...spec.launchAccount,
      directLoginRevision: () => revision,
      followDirectLogin: () => ({ ready: Promise.resolve(), release }),
      onSharedServersRetire: () => {
        revision += 1
        return unsubscribe
      }
    }
  }
  await expect(watchAcpStoreAccount(account)).rejects.toThrow('Login changed')
  expect(release).toHaveBeenCalledOnce()
  expect(unsubscribe).toHaveBeenCalledOnce()
})

it.runIf(process.platform === 'darwin')(
  'installs one file poll per login even on directory attachment retries',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agy-poll-'))
    const controller = new AbortController()
    const store = { dir, file: 'login', keychain: false }
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        loginStore.followAgyFileStore([store], store, controller.signal, () => {})
      }
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1)
    } finally {
      controller.abort()
      await rm(dir, { recursive: true, force: true })
    }
  }
)

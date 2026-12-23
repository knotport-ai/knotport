import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import { GITHUB_BROKER_TOKEN_ENV } from '../../shared/security/github-broker-contract'
import { enterAcpListingAccount } from '../acp/discovery/acp-listing-account'
import { createAcpAgentConnection } from '../acp/process/acp-agent-connection'
import { createClaudeCodeProcessSpawn } from '../claude/child-process/claude-agent-sdk-process-spawn'
import { spawnCodexAppServerConnection } from '../codex/app-server/codex-app-server-connection'
import { runAgentModelCatalogSession } from '../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { AgentModelCatalogStore } from '../native-chat/agent-model-catalog/agent-model-catalog-store'
import type { ProviderProcessSpawner } from '../provider-process/provider-process-spawn'
import { prepareGuardForLaunch } from './launch-guard-preparation'
import { isVerifiedLocalOwnerExecution } from './ordinary-owner-authority'
import { recordedSessionReadScope, sessionScopeAllows } from './session-read-scope'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import { withOrchestrationWorkerTerminalSandbox } from './worker-terminal-sandbox'
import * as WorkspaceGuard from './workspace-sandbox-guard'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'

const app = vi.hoisted(() => ({ resources: '', version: '', packaged: true }))
vi.mock('../../shared/app-lifecycle/app-environment', async (original) => ({
  ...(await original<object>()),
  hasAppEnvironment: () => true,
  getAppEnvironment: () => ({
    getVersion: () => app.version,
    getAppPath: () => app.resources,
    getPath: () => app.resources,
    isPackaged: () => app.packaged
  })
}))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => app.resources,
  isPackagedDesktop: () => app.packaged
}))
vi.mock('./workspace-sandbox-guard', async (original) => {
  const actual = await original<typeof WorkspaceGuard>()
  return {
    ...actual,
    prepareWorkspaceSandbox: vi.fn(actual.prepareWorkspaceSandbox),
    resolveWorkspaceSandboxGuard: vi.fn(actual.resolveWorkspaceSandboxGuard)
  }
})

const prepared = vi.mocked(WorkspaceGuard.prepareWorkspaceSandbox)
const required = vi.mocked(WorkspaceGuard.resolveWorkspaceSandboxGuard)
const REFUSAL = /bin\/knotport-guard is missing or failed its sandbox check/
const REGULAR_VERSIONS = ['0.1.9', '0.1.9-preview.1', '0.1.9-nightly.1']

const ownerLaunches: Record<string, AgentSandboxLaunchOptions> = {
  'a main chat': { sessionId: 'main', actsFor: 'owner' },
  'a Bot Home chat': { sessionId: 'home', actsFor: 'owner', principalKind: 'bot', botId: 'b' },
  'a new or resumed worker': {
    sessionId: 'ctx_worker',
    actsFor: 'owner',
    principalKind: 'worker',
    githubWorkerDispatch: true
  },
  'a scheduled run': { sessionId: 'scheduled', actsFor: 'owner', principalKind: 'automation' }
}
const otherLaunches: Record<string, AgentSandboxLaunchOptions> = {
  'a turn for someone else': {
    sessionId: 'bot-member-confined-1',
    actsFor: 'non_owner',
    profile: 'confined-chat'
  },
  'a tainted chat': { sessionId: 'tainted', actsFor: 'owner', tainted: true },
  'a worker of a revoked dispatch': {
    sessionId: 'revoked',
    actsFor: 'non_owner',
    principalKind: 'worker',
    githubWorkerDispatch: true,
    blockOwnerHostWrites: true
  },
  'an unattended project chat': {
    sessionId: 'unattended',
    actsFor: 'owner',
    githubProjectUnattended: true,
    tainted: true
  },
  'a launch with no recorded identity': {}
}
const launches = { ...ownerLaunches, ...otherLaunches }
const OWNER_AUTHORITY = [
  'GH_TOKEN',
  GITHUB_BROKER_TOKEN_ENV,
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
]

const env = () => ({
  PATH: '/usr/bin:/bin',
  HOME: app.resources,
  GH_TOKEN: 'project-token',
  [GITHUB_BROKER_TOKEN_ENV]: 'broker',
  [AGENT_CAPABILITY_TOKEN_ENV]: 'owner-capability',
  [AGENT_RPC_ENDPOINT_ENV]: '/tmp/owner.sock'
})

function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    pid: 42424,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    killed: false,
    exitCode: null,
    signalCode: null,
    kill: vi.fn(() => true)
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the connections only use the streams, events and kill given here.
  return child as never
}

const providers = {
  codex: async (sandbox: AgentSandboxLaunchOptions | undefined, spawn: ProviderProcessSpawner) => {
    const connection = await spawnCodexAppServerConnection(
      { command: '/opt/codex', args: ['app-server'], cwd: app.resources, env: env(), sandbox },
      {},
      spawn
    )
    await connection.close()
  },
  antigravity: async (
    sandbox: AgentSandboxLaunchOptions | undefined,
    spawn: ProviderProcessSpawner
  ) => {
    const connection = createAcpAgentConnection(
      { command: '/opt/antigravity', args: ['acp'], cwd: app.resources, env: env(), sandbox },
      {},
      spawn
    )
    await connection.close()
  },
  claude: async (sandbox: AgentSandboxLaunchOptions | undefined, spawn: ProviderProcessSpawner) => {
    createClaudeCodeProcessSpawn(spawn, process.platform, {
      pathToClaudeCodeExecutable: '/opt/claude',
      sandbox
    }).spawn({
      command: '/opt/claude',
      args: ['--output-format', 'stream-json'],
      cwd: app.resources,
      env: env(),
      signal: new AbortController().signal
    })
  }
}
const providerNames = ['codex', 'antigravity', 'claude'] as const

const wrap = (sandbox: AgentSandboxLaunchOptions) =>
  wrapAgentSpawnWithWorkspaceSandbox({
    ...sandbox,
    command: '/opt/agent',
    args: ['acp'],
    cwd: join(app.resources, 'work'),
    homeDir: app.resources,
    env: env(),
    platform: 'darwin'
  })

const terminalWorker = (sandbox: AgentSandboxLaunchOptions) =>
  withOrchestrationWorkerTerminalSandbox(
    { launchSource: 'orchestration', command: 'claude --worker', env: env() },
    app.resources,
    'darwin',
    false,
    { id: 'claude' },
    sandbox
  )

function hardenNightly(): void {
  app.version = '0.1.9-nightly.1'
  vi.stubEnv('KNOTPORT_NIGHTLY_OWNER_HARDENING', '1')
}

beforeEach(() => {
  // An installed app whose bin/knotport-guard does not exist.
  app.resources = mkdtempSync(join(tmpdir(), 'packaged-launch-'))
  app.packaged = true
  app.version = '0.1.9'
  vi.stubEnv('KNOTPORT_NIGHTLY_OWNER_HARDENING', '')
  prepared.mockReset()
  required.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(app.resources, { recursive: true, force: true })
})

describe.each(REGULAR_VERSIONS)('packaged %s without a guard binary', (version) => {
  beforeEach(() => {
    app.version = version
  })
  afterEach(() => {
    expect(prepared).not.toHaveBeenCalled()
    expect(required).not.toHaveBeenCalled()
  })

  it.each(Object.keys(launches))('starts every provider directly for %s', async (kind) => {
    const sandbox = launches[kind]!
    expect(isVerifiedLocalOwnerExecution(sandbox)).toBe(kind in ownerLaunches)
    for (const provider of providerNames) {
      const spawned: Parameters<ProviderProcessSpawner>[0][] = []
      await prepareGuardForLaunch(sandbox)
      await providers[provider](sandbox, (spec) => {
        spawned.push(spec)
        return fakeChild()
      })
      expect(spawned).toHaveLength(1)
      const argv = [spawned[0]!.program, ...(spawned[0]!.args ?? [])]
      expect(argv).toContain(`/opt/${provider}`)
      expect(argv.join(' ')).not.toMatch(/knotport-guard|--policy-json|sandbox-exec/)
    }
  })

  it.each(Object.keys(launches))('starts a terminal worker directly for %s', async (kind) => {
    const launch = await terminalWorker(launches[kind]!)
    expect(launch.command).toContain('claude --worker')
    expect(launch.command).not.toMatch(/knotport-guard|--policy-json|sandbox-exec/)
  })

  it.each(providerNames)('runs a %s model listing, which records no identity', async (provider) => {
    const spawned: string[] = []
    const gate = await enterAcpListingAccount(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a listing with no account files or launch gate reads neither.
      { spec: { account: {} }, env: env() } as never,
      new AbortController().signal,
      () => undefined,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only a launch gate would read the account home.
      undefined as never
    )
    const models = await runAgentModelCatalogSession(
      () => ({ close: async () => true }),
      async () => {
        await providers[provider](undefined, (spec) => {
          spawned.push([spec.program, ...(spec.args ?? [])].join(' '))
          return fakeChild()
        })
        return ['model']
      },
      { label: 'fixture' }
    )
    gate.leave()
    expect(models).toEqual(['model'])
    expect(spawned).toHaveLength(1)
    expect(spawned[0]).not.toMatch(/knotport-guard|--policy-json|sandbox-exec/)
  })
})

describe('one rule for preparing and requiring the guard', () => {
  const builds = [
    ...REGULAR_VERSIONS.map((version) => ({ version, hardened: false })),
    { version: '0.1.9', hardened: true, ignored: true },
    { version: '0.1.9-nightly.1', hardened: true }
  ]
  const cases = builds.flatMap((build) =>
    [true, false].flatMap((packaged) =>
      [undefined, false, true].flatMap((explicit) =>
        Object.keys(launches).map((kind) => ({ ...build, packaged, explicit, kind }))
      )
    )
  )

  it('never requires a guard that the launch did not prepare, packaged or not', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const input of cases) {
      app.version = input.version
      app.packaged = input.packaged
      vi.stubEnv('KNOTPORT_NIGHTLY_OWNER_HARDENING', input.hardened ? '1' : '')
      prepared.mockReset()
      required.mockReset().mockReturnValue('/fixture/guard')
      const sandbox = { ...launches[input.kind], workspaceSandboxEnabled: input.explicit }
      await prepareGuardForLaunch(sandbox, 'darwin')
      const wrapped = wrap(sandbox)
      const needed = input.explicit === true || (input.hardened && !('ignored' in input))
      expect(prepared, JSON.stringify(input)).toHaveBeenCalledTimes(needed ? 1 : 0)
      // Only an unpackaged run may turn off a hardened guard it prepared.
      if (!needed || input.packaged || input.explicit !== false) {
        expect(required, JSON.stringify(input)).toHaveBeenCalledTimes(needed ? 1 : 0)
        expect(wrapped.sandboxed, JSON.stringify(input)).toBe(needed)
      }
    }
  })
})

describe('what stays enforced', () => {
  it.each(Object.keys(otherLaunches))('gives %s none of the owner’s authority', async (kind) => {
    const wrapped = wrap(otherLaunches[kind]!)
    expect(wrapped.nativeOwnerExecution).toBeUndefined()
    for (const key of OWNER_AUTHORITY) {
      expect(wrapped.env[key]).toBeUndefined()
      expect(wrapped.envToDelete).toContain(key)
    }
  })

  it('keeps attachments of a turn for someone else out of the owner’s credentials', async () => {
    wrap(otherLaunches['a turn for someone else']!)
    const scope = recordedSessionReadScope('bot-member-confined-1')!
    for (const secret of ['.ssh/id_ed25519', '.codex/auth.json', '.config/gh/hosts.yml']) {
      expect(await sessionScopeAllows(scope, join(app.resources, secret))).toBe(false)
    }
  })

  it.each(Object.keys(launches))(
    'still refuses %s when a hardened guard is missing',
    async (kind) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      hardenNightly()
      await prepareGuardForLaunch(launches[kind], 'darwin')
      expect(() => wrap(launches[kind]!)).toThrow(REFUSAL)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('is missing or not executable'))
      await expect(terminalWorker(launches[kind]!)).rejects.toThrow(REFUSAL)
    }
  )

  it('still refuses an explicit workspace sandbox when its guard is missing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const sandbox = { ...launches['a main chat'], workspaceSandboxEnabled: true }
    await prepareGuardForLaunch(sandbox, 'darwin')
    expect(() => wrap(sandbox)).toThrow(REFUSAL)
  })
})

it('logs a refused model listing instead of dropping it', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  hardenNightly()
  await prepareGuardForLaunch(undefined, 'darwin')
  const store = new AgentModelCatalogStore()
  await store.refresh('fixture', 'antigravity', async () => {
    wrap({})
    throw new Error('unreachable')
  })
  expect(warn).toHaveBeenCalledWith(
    '[agent-model-catalog] Could not list antigravity models: launch refused (workspaceSandboxUnavailable)'
  )
  expect(store.failureDetail('fixture')).toMatch(REFUSAL)
})

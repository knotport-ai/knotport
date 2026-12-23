import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import { GITHUB_BROKER_TOKEN_ENV } from '../../shared/security/github-broker-contract'
import { createAcpAgentConnection } from '../acp/process/acp-agent-connection'
import { createClaudeCodeProcessSpawn } from '../claude/child-process/claude-agent-sdk-process-spawn'
import { spawnCodexAppServerConnection } from '../codex/app-server/codex-app-server-connection'
import { runAgentModelCatalogSession } from '../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { acquireSessionRoute } from '../native-chat/agent-session-wire/providers/structured-agent-session-acquisition-route'
import type { ProviderProcessSpawner } from '../provider-process/provider-process-spawn'
import { hardenForThisTest } from './nightly-hardening.test-fixture'
import { isVerifiedLocalOwnerExecution } from './ordinary-owner-authority'
import { recordedSessionReadScope, sessionScopeAllows } from './session-read-scope'
import { evaluateShellToolGuard } from './shell-command-guard'
import { clearSessionTaint, markSessionTainted } from './taint-policy'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import { withOrchestrationWorkerTerminalSandbox } from './worker-terminal-sandbox'
import { prepareWorkspaceSandbox } from './workspace-sandbox-guard'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'

const desktop = vi.hoisted(() => ({ resources: '' }))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => desktop.resources,
  isPackagedDesktop: () => true
}))

const SESSION = 'handoff-session'
const REFUSAL = /bin\/knotport-guard is missing or failed its sandbox check/

/** What a session the host cannot treat as verified owner execution launches with. */
const launches: Record<string, AgentSandboxLaunchOptions> = {
  'a cross-bot handoff': { sessionId: SESSION, actsFor: 'owner', principalKind: 'bot', botId: 'b' },
  'a tainted session': { sessionId: 'tainted', actsFor: 'owner', tainted: true },
  'a worker of a revoked dispatch': {
    sessionId: 'ctx_worker',
    actsFor: 'non_owner',
    principalKind: 'worker',
    githubWorkerDispatch: true,
    blockOwnerHostWrites: true
  },
  'an unattended project chat': {
    sessionId: 'unattended',
    actsFor: 'owner',
    principalKind: 'automation',
    githubProjectUnattended: true,
    tainted: true
  },
  'a turn for someone else': {
    sessionId: 'bot-member-confined-1',
    actsFor: 'non_owner',
    profile: 'confined-chat'
  },
  'a launch with no recorded identity': {}
}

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

const env = () => ({
  PATH: '/usr/bin:/bin',
  HOME: desktop.resources,
  KNOTPORT_GUARD_BIN: '/fixture/guard',
  GH_TOKEN: 'project-token',
  [GITHUB_BROKER_TOKEN_ENV]: 'broker',
  [AGENT_CAPABILITY_TOKEN_ENV]: 'owner-capability',
  [AGENT_RPC_ENDPOINT_ENV]: '/tmp/owner.sock'
})

const providers = {
  codex: async (sandbox: AgentSandboxLaunchOptions, spawn: ProviderProcessSpawner) => {
    const connection = await spawnCodexAppServerConnection(
      { command: '/opt/codex', args: ['app-server'], cwd: desktop.resources, env: env(), sandbox },
      {},
      spawn
    )
    await connection.close()
  },
  antigravity: async (sandbox: AgentSandboxLaunchOptions, spawn: ProviderProcessSpawner) => {
    const connection = createAcpAgentConnection(
      { command: '/opt/antigravity', args: ['acp'], cwd: desktop.resources, env: env(), sandbox },
      {},
      spawn
    )
    await connection.close()
  },
  claude: async (sandbox: AgentSandboxLaunchOptions, spawn: ProviderProcessSpawner) => {
    createClaudeCodeProcessSpawn(spawn, process.platform, {
      pathToClaudeCodeExecutable: '/opt/claude',
      sandbox
    }).spawn({
      command: '/opt/claude',
      args: ['--output-format', 'stream-json'],
      cwd: desktop.resources,
      env: env(),
      signal: new AbortController().signal
    })
  }
}

/** Starts a provider the way the session host does: route, adapter, then its synchronous spawn. */
async function start(provider: keyof typeof providers, sandbox: AgentSandboxLaunchOptions) {
  const specs: Parameters<ProviderProcessSpawner>[0][] = []
  const input = { identity: { sessionId: sandbox.sessionId ?? 'none' }, fence: 1, spawnToken: 't' }
  const registration = {
    adapter: {
      acquire: async () => {
        await providers[provider](sandbox, (spec) => {
          specs.push(spec)
          return fakeChild()
        })
        return { process: null }
      }
    }
  }
  await acquireSessionRoute(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the route reads only the identity, fence and token.
    input as never,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the route calls only the adapter's acquire.
    registration as never,
    new Map(),
    () => false
  )
  return specs
}

beforeEach(() => {
  desktop.resources = mkdtempSync(join(tmpdir(), 'regular-native-'))
  markSessionTainted(SESSION, 'bot_handoff')
})

afterEach(() => {
  clearSessionTaint(SESSION)
  rmSync(desktop.resources, { recursive: true, force: true })
})

function installFailingGuard() {
  mkdirSync(join(desktop.resources, 'bin'))
  writeFileSync(join(desktop.resources, 'bin', 'knotport-guard'), '#!/bin/sh\nexit 1\n', {
    mode: 0o755
  })
}

describe.each(['missing', 'failing its check'])('a regular build with its guard %s', (state) => {
  beforeEach(async () => {
    if (state !== 'missing') {
      installFailingGuard()
    }
    await prepareWorkspaceSandbox('darwin')
  })

  it.each(Object.keys(launches))('starts Codex, Antigravity and Claude for %s', async (kind) => {
    const sandbox = launches[kind]!
    expect(isVerifiedLocalOwnerExecution(sandbox)).toBe(false)
    for (const provider of ['codex', 'antigravity', 'claude'] as const) {
      const [spec, ...rest] = await start(provider, sandbox)
      expect(rest).toEqual([])
      const argv = [spec!.program, ...(spec!.args ?? [])]
      expect(argv).toContain(`/opt/${provider}`)
      expect(argv.join(' ')).not.toContain('--policy-json')
      // Running natively hands over none of the owner's authority.
      for (const key of [
        'KNOTPORT_GUARD_BIN',
        'GH_TOKEN',
        GITHUB_BROKER_TOKEN_ENV,
        AGENT_CAPABILITY_TOKEN_ENV,
        AGENT_RPC_ENDPOINT_ENV
      ]) {
        expect(spec!.env?.[key]).toBeUndefined()
      }
    }
  })

  it('starts a terminal worker, and strips inherited owner grants in its shell', async () => {
    for (const sandbox of [undefined, launches['a worker of a revoked dispatch']]) {
      const launch = await withOrchestrationWorkerTerminalSandbox(
        { launchSource: 'orchestration', command: 'claude --worker', env: env() },
        desktop.resources,
        'darwin',
        false,
        { id: 'claude' },
        sandbox
      )
      expect(launch.command).toContain('claude --worker')
      expect(launch.command).not.toContain('knotport-guard')
      expect(launch.command).toMatch(new RegExp(`unset [^\\n]*${AGENT_CAPABILITY_TOKEN_ENV}`))
      expect(launch.env?.[AGENT_CAPABILITY_TOKEN_ENV]).toBeUndefined()
    }
  })

  it('lists models from a probe that has no session', async () => {
    const spawned: string[] = []
    const models = await runAgentModelCatalogSession(
      () =>
        createAcpAgentConnection(
          { command: '/opt/antigravity', args: ['acp'], cwd: desktop.resources, env: env() },
          {},
          (spec) => {
            spawned.push([spec.program, ...(spec.args ?? [])].join(' '))
            return fakeChild()
          }
        ),
      async () => ['model'],
      { label: 'fixture' }
    )
    expect(models).toEqual(['model'])
    expect(spawned).toHaveLength(1)
    expect(spawned[0]).not.toContain('--policy-json')
  })
})

it('keeps a native handoff’s attachments to its own folders and its risky commands on approval', async () => {
  const cwd = join(desktop.resources, 'work')
  wrapAgentSpawnWithWorkspaceSandbox({
    ...launches['a cross-bot handoff'],
    command: 'codex',
    args: [],
    cwd,
    platform: 'linux'
  })
  const scope = recordedSessionReadScope(SESSION)!
  expect(await sessionScopeAllows(scope, join(cwd, 'result.md'))).toBe(true)
  expect(await sessionScopeAllows(scope, join(desktop.resources, '.ssh', 'id_ed25519'))).toBe(false)
  const push = { command: 'git push --force origin main' }
  expect(
    await evaluateShellToolGuard('Bash', push, { sessionId: SESSION }, { binaryPath: null })
  ).toMatchObject({ action: 'ask', rule: 'git-force-push' })
})

describe('Nightly hardening', () => {
  it.each(Object.keys(launches))('still refuses %s when its guard fails', async (kind) => {
    hardenForThisTest()
    installFailingGuard()
    await prepareWorkspaceSandbox('darwin')
    expect(() =>
      wrapAgentSpawnWithWorkspaceSandbox({
        ...launches[kind],
        command: 'codex',
        args: [],
        platform: 'darwin'
      })
    ).toThrow(REFUSAL)
  })

  it.runIf(process.platform === 'darwin')(
    'still refuses all three providers and terminal workers without a guard',
    async () => {
      hardenForThisTest()
      for (const provider of ['codex', 'antigravity', 'claude'] as const) {
        await expect(start(provider, launches['a cross-bot handoff']!)).rejects.toThrow(REFUSAL)
      }
      await expect(
        withOrchestrationWorkerTerminalSandbox(
          { launchSource: 'orchestration', command: 'claude' },
          desktop.resources,
          'darwin',
          false,
          { id: 'claude' }
        )
      ).rejects.toThrow(REFUSAL)
    }
  )
})

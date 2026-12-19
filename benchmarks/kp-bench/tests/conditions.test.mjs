import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResourceTelemetryClient } from '../../../src/main/native-backend/resource-telemetry.ts'
import { resourceSocketPath } from '../../../src/main/native-backend/resource-telemetry-socket.ts'
import { classifyProviderLimit } from '../../../src/main/providers/failover/provider-limit-classification.ts'
import { ProviderLimitLedger } from '../../../src/main/providers/failover/provider-limit-ledger.ts'
import {
  isProviderRateLimited,
  selectHealthyFallbackProvider
} from '../../../src/shared/bots/provider-failover.ts'
import { resourcePolicyMode } from '../../../src/shared/orchestration/resource-telemetry.ts'
import { BaseDriftRefusal } from '../conditions/base-drift.mjs'
import {
  BaseDriftInjector,
  BenchmarkProcessRegistry,
  ProcessFaultController,
  ProcessFaultRefusal,
  ProviderLimitInjector,
  ServeRestartController,
  TelemetryInjector,
  createConditionSet,
  isTriggerDue,
  validateConditions,
  withConditions
} from '../conditions/index.mjs'
import { buildResourceSample, resourceSocketPathFor } from '../conditions/telemetry-injector.mjs'

const TEST_TIMEOUT_MS = 60_000
const posixOnly = process.platform === 'win32'
const cleanups = []
const tempDirs = []

function makeTempDir(prefix) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

async function waitFor(predicate, { timeoutMs = 10_000, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

function processState(pid) {
  return execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim()
}

function git(cwd, ...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=kp-bench',
      '-c',
      'user.email=kp-bench@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim()
}

const AT = { turn: 1 }
const VALID = {
  telemetry: { kind: 'telemetry-policy', at: AT, policyMode: 'battery-low' },
  provider: { kind: 'provider-limit', at: AT, provider: 'claude', cooldownSeconds: 120 },
  process: { kind: 'process-fault', at: AT, action: 'kill', target: 'worker' },
  serve: { kind: 'serve-restart', at: AT, mode: 'crash', downtimeMs: 50 },
  drift: { kind: 'base-drift', at: { phase: 'review' }, branch: 'main' }
}

describe('condition schema validation', () => {
  it('accepts one valid descriptor per controller kind and rejects invalid ones', () => {
    expect(validateConditions(Object.values(VALID))).toEqual({ ok: true, errors: [] })
    const invalid = [
      { kind: 'telemetry-policy', at: AT },
      { kind: 'provider-limit', at: AT, provider: 'claude' },
      { kind: 'process-fault', at: AT, action: 'explode' },
      { kind: 'serve-restart', at: {}, mode: 'graceful' },
      { kind: 'base-drift', at: AT, files: [{ path: 'a.txt' }] },
      { ...VALID.provider, extra: true }
    ]
    const result = validateConditions(invalid)
    expect(result.ok).toBe(false)
    expect(result.errors.map((error) => error.index)).toEqual([0, 1, 2, 3, 4, 5])
    expect(() => createConditionSet(invalid, {})).toThrow(/Invalid fixtures.conditions/)
    expect(validateConditions({}).ok).toBe(false)
  })

  it('evaluates triggers by turn, seconds, phase and worker', () => {
    expect(isTriggerDue({ turn: 2 }, { turn: 1 })).toBe(false)
    expect(isTriggerDue({ turn: 2 }, { turn: 2 })).toBe(true)
    expect(isTriggerDue({ seconds: 5 }, { seconds: 4.9 })).toBe(false)
    expect(isTriggerDue({ phase: 'review' }, { phase: 'review', turn: 9 })).toBe(true)
    expect(isTriggerDue({ turn: 1, worker: 'w2' }, { turn: 3, worker: 'w1' })).toBe(false)
  })
})

describe('telemetry-injector', () => {
  it('emits power readings that Knotport classifies as each policy mode', () => {
    for (const policyMode of ['ac-full', 'battery-eco', 'battery-low', 'sleep-paused']) {
      const sample = buildResourceSample(
        { policyMode, memoryPressure: 'warn' },
        { seq: 1, startedAtMs: 1 }
      )
      expect(resourcePolicyMode(sample.power, sample.sleeping)).toBe(policyMode)
      expect(sample.host.memoryPressure).toBe('warning')
    }
  })

  it.skipIf(posixOnly)(
    'drives ResourceTelemetryClient through a policy sequence and removes its socket',
    async () => {
      const profile = makeTempDir('kp-cond-profile-')
      expect(resourceSocketPathFor(profile)).toBe(resourceSocketPath(profile))
      const injector = new TelemetryInjector(
        {
          kind: 'telemetry-policy',
          at: AT,
          sequence: [
            { policyMode: 'battery-eco', durationSeconds: 0.3 },
            { policyMode: 'battery-low', memoryPressure: 'critical', durationSeconds: 0.3 },
            { policyMode: 'ac-full', memoryPressure: 'nominal' }
          ]
        },
        { profile }
      )
      cleanups.push(() => injector.dispose())
      await injector.start()
      // macOS uses the real openResourceSocket(profile); elsewhere the client gets the same socket.
      const open =
        process.platform === 'darwin'
          ? undefined
          : async () =>
              new Promise((resolve, reject) => {
                const socket = createConnection({ path: injector.socketPath })
                socket.once('connect', () => resolve(socket))
                socket.once('error', reject)
              })
      const client = new ResourceTelemetryClient(profile, profile, open)
      const seen = []
      const stop = client.subscribe((snapshot) => {
        const label = `${snapshot.source}:${snapshot.power.policyMode}:${snapshot.host.memoryPressure}`
        if (seen.at(-1) !== label) {
          seen.push(label)
        }
      })
      cleanups.push(async () => stop())
      await waitFor(() => seen.includes('native:ac-full:normal'), { label: 'baseline frame' })
      await injector.fire()
      await waitFor(() => seen.at(-1) === 'native:ac-full:normal' && seen.length >= 4, {
        label: 'sequence to finish'
      })
      expect(seen.filter((label) => label.startsWith('native:'))).toEqual([
        'native:ac-full:normal',
        'native:battery-eco:normal',
        'native:battery-low:critical',
        'native:ac-full:normal'
      ])
      stop()
      await injector.dispose()
      expect(existsSync(injector.socketPath)).toBe(false)
      expect(existsSync(path.dirname(injector.socketPath))).toBe(false)
    },
    TEST_TIMEOUT_MS
  )
})

describe('provider-limit-injector', () => {
  it('seeds a ledger cooldown that makes failover pick a healthy fallback until it resets', async () => {
    let now = 1_800_000_000_000
    const ledger = new ProviderLimitLedger(() => now)
    const injector = new ProviderLimitInjector(VALID.provider, {
      ledger,
      clock: () => now,
      healthyAgents: ['claude', 'codex', 'gemini']
    })
    const fetcher = injector.rateLimitFetcher()
    const choose = async () => {
      const rateLimits = await fetcher.getState()
      return selectHealthyFallbackProvider({
        currentAgent: 'claude',
        readyAgents: ['claude', 'codex', 'gemini'],
        rateLimits,
        excludeAgents: [...ledger.unavailableAgents()],
        forceSwitch: ledger.get('claude') !== undefined,
        now
      })
    }
    expect(await choose()).toBeNull()
    const fired = await injector.fire()
    expect(fired).toMatchObject({ provider: 'claude', reason: 'quota', until: now + 120_000 })
    expect(ledger.get('claude')).toMatchObject({ reason: 'quota', resetsAt: now + 120_000 })
    expect(isProviderRateLimited('claude', await fetcher.getState(), now)).toBe(true)
    expect(await choose()).toMatchObject({ agent: 'codex' })
    now += 121_000
    expect(ledger.get('claude')).toBeUndefined()
    expect(isProviderRateLimited('claude', await fetcher.getState(), now)).toBe(false)
    expect(await choose()).toBeNull()
  })

  it('arms the existing simulated-limit hook so the provider refuses the trigger turn', async () => {
    const injector = new ProviderLimitInjector(
      { ...VALID.provider, at: { turn: 2 } },
      { ledger: new ProviderLimitLedger() }
    )
    const env = injector.childEnv()
    expect(env).toEqual({ KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT: 'claude:quota@2' })
    const previous = process.env.KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT
    process.env.KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT = env.KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT
    cleanups.push(async () => {
      if (previous === undefined) {
        delete process.env.KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT
      } else {
        process.env.KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT = previous
      }
      vi.resetModules()
    })
    vi.resetModules()
    const { simulatedProviderLimitRefusal } =
      await import('../../../src/main/providers/failover/simulated-provider-limit.ts')
    expect(simulatedProviderLimitRefusal('kp-bench-chat', 'claude')).toBeNull()
    const refusal = simulatedProviderLimitRefusal('kp-bench-chat', 'claude')
    expect(refusal).toBeTruthy()
    expect(classifyProviderLimit({ text: refusal })?.kind).toBe('quota')
  })
})

const CHILD_WITH_GRANDCHILD = `
const { spawn } = require('node:child_process')
const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
require('node:fs').writeFileSync(process.argv[1], String(grandchild.pid))
setInterval(() => {}, 1000)
`

describe.skipIf(posixOnly)('process-fault', () => {
  it('refuses the runner, its parent and unregistered targets', () => {
    const registry = new BenchmarkProcessRegistry()
    expect(() => registry.register(process.pid, 'self')).toThrow(ProcessFaultRefusal)
    expect(() => registry.register(process.ppid, 'parent')).toThrow(ProcessFaultRefusal)
    expect(() => registry.register(1, 'init')).toThrow(ProcessFaultRefusal)
    expect(() => registry.resolve('nobody')).toThrow(ProcessFaultRefusal)
  })

  it(
    'pauses and resumes, then kills and reaps a registered child and its process group',
    async () => {
      const registry = new BenchmarkProcessRegistry()
      cleanups.push(() => registry.dispose())
      const pidFile = path.join(makeTempDir('kp-cond-proc-'), 'grandchild.pid')
      const entry = registry.spawn('worker', process.execPath, [
        '-e',
        CHILD_WITH_GRANDCHILD,
        pidFile
      ])
      const grandchild = Number(
        await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8'))
      )

      const pause = new ProcessFaultController(
        { kind: 'process-fault', at: AT, action: 'pause', target: 'worker', durationSeconds: 0.4 },
        { registry }
      )
      const paused = pause.fire()
      await waitFor(() => processState(entry.pid).startsWith('T'), { label: 'SIGSTOP' })
      expect(await paused).toMatchObject({ signal: 'SIGSTOP', delivered: true, resumed: true })
      expect(processState(entry.pid).startsWith('T')).toBe(false)

      const kill = new ProcessFaultController(VALID.process, { registry })
      const killed = await kill.fire()
      expect(killed).toMatchObject({ pid: entry.pid, signal: 'SIGKILL', reaped: true })
      expect(killed.exit.signal).toBe('SIGKILL')
      await waitFor(() => !isAlive(grandchild), { label: 'grandchild exit' })
      expect(isAlive(entry.pid)).toBe(false)
    },
    TEST_TIMEOUT_MS
  )
})

const ECHO_SERVER = `
const net = require('node:net')
const { spawn } = require('node:child_process')
const [port, host] = process.argv.slice(1)
spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
net.createServer((socket) => socket.on('data', (data) => socket.write('pid ' + process.pid + ' ' + data))).listen(Number(port), host)
process.on('SIGTERM', () => process.exit(0))
`

function echo(port, text = 'ping') {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    socket.once('error', reject)
    socket.once('data', (data) => {
      socket.destroy()
      resolve(data.toString())
    })
    socket.once('connect', () => socket.write(text))
  })
}

function groupMembers(pgid) {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' })
  return out
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([pid, group]) => group === pgid && pid !== pgid)
    .map(([pid]) => pid)
}

describe.skipIf(posixOnly)('serve-restart', () => {
  it(
    'restarts the server on the pinned port, drops gateway sockets, and leaves no children',
    async () => {
      const { spawn } = await import('node:child_process')
      const launch = ({ port, host }) =>
        spawn(process.execPath, ['-e', ECHO_SERVER, String(port), host], {
          stdio: 'ignore',
          detached: true
        })
      const controller = new ServeRestartController(
        { ...VALID.serve, mode: 'graceful' },
        { launch }
      )
      cleanups.push(() => controller.dispose())
      const { port, servePort } = await controller.start()
      const firstPid = controller.current.pid
      expect(await echo(port)).toBe(`pid ${firstPid} ping`)

      const graceful = await controller.fire()
      expect(graceful).toMatchObject({ mode: 'graceful', previousPid: firstPid })
      expect(graceful.pid).not.toBe(firstPid)
      expect(controller.endpoint.servePort).toBe(servePort)
      expect(await echo(port)).toBe(`pid ${graceful.pid} ping`)
      expect(groupMembers(firstPid)).toEqual([])

      controller.condition = { ...VALID.serve, mode: 'crash' }
      const crash = await controller.fire()
      expect(crash.previousExit.signal).toBe('SIGKILL')
      expect(await echo(port)).toBe(`pid ${crash.pid} ping`)

      const held = createConnection({ host: '127.0.0.1', port })
      // A dropped gateway resets the connection; the reset is the expected outcome.
      held.on('error', () => {})
      await new Promise((resolve) => held.once('connect', resolve))
      const closed = new Promise((resolve) => held.once('close', resolve))
      controller.condition = { ...VALID.serve, mode: 'gateway-drop', downtimeMs: 100 }
      const drop = await controller.fire()
      await closed
      expect(drop).toMatchObject({ mode: 'gateway-drop', pid: crash.pid })
      expect(drop.droppedSockets).toBeGreaterThan(0)
      expect(await echo(port)).toBe(`pid ${crash.pid} ping`)

      const pids = controller.launched.map((record) => record.pid)
      await controller.dispose()
      expect(controller.liveServerPids()).toEqual([])
      for (const pid of pids) {
        expect(isAlive(pid)).toBe(false)
        expect(groupMembers(pid)).toEqual([])
      }
    },
    TEST_TIMEOUT_MS
  )
})

describe('base-drift', () => {
  function createBenchRepo() {
    const repo = makeTempDir('kp-cond-repo-')
    git(repo, 'init', '-q', '-b', 'main')
    writeFileSync(path.join(repo, 'README.md'), '# fixture\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'Base')
    git(repo, 'checkout', '-q', '-b', 'work')
    return { repo, base: git(repo, 'rev-parse', 'main') }
  }

  it(
    'advances the base branch with a deterministic commit without touching the worktree',
    async () => {
      const { repo, base } = createBenchRepo()
      const condition = {
        ...VALID.drift,
        commitMessage: 'Upstream drift',
        files: [{ path: 'src/drift.txt', content: 'drift\n' }]
      }
      const injector = new BaseDriftInjector(condition, { repoPath: repo, revertOnDispose: true })
      const result = await injector.fire()
      expect(result).toMatchObject({ branch: 'main', previousSha: base, files: ['src/drift.txt'] })
      expect(git(repo, 'rev-parse', 'main')).toBe(result.newSha)
      expect(git(repo, 'rev-parse', `${result.newSha}^`)).toBe(base)
      expect(git(repo, 'show', `${result.newSha}:src/drift.txt`)).toBe('drift')
      expect(git(repo, 'status', '--porcelain')).toBe('')
      expect(existsSync(path.join(repo, 'src/drift.txt'))).toBe(false)

      expect(await injector.dispose()).toEqual({ reverted: true })
      expect(git(repo, 'rev-parse', 'main')).toBe(base)
      const again = await new BaseDriftInjector(condition, { repoPath: repo }).fire()
      expect(again.newSha).toBe(result.newSha)
    },
    TEST_TIMEOUT_MS
  )

  it('refuses unsafe paths and a base branch that is checked out', async () => {
    const { repo } = createBenchRepo()
    expect(
      () =>
        new BaseDriftInjector(
          { ...VALID.drift, files: [{ path: '../x', content: '' }] },
          { repoPath: repo }
        )
    ).toThrow(BaseDriftRefusal)
    git(repo, 'checkout', '-q', 'main')
    await expect(new BaseDriftInjector(VALID.drift, { repoPath: repo }).fire()).rejects.toThrow(
      BaseDriftRefusal
    )
  })
})

describe('condition dispatcher', () => {
  it(
    'fires each condition once when due and tears everything down even when the run throws',
    async () => {
      const ledger = new ProviderLimitLedger()
      const { repo, base } = (() => {
        const dir = makeTempDir('kp-cond-dispatch-')
        git(dir, 'init', '-q', '-b', 'main')
        writeFileSync(path.join(dir, 'a.txt'), 'a\n')
        git(dir, 'add', '-A')
        git(dir, 'commit', '-q', '-m', 'Base')
        git(dir, 'checkout', '-q', '-b', 'work')
        return { repo: dir, base: git(dir, 'rev-parse', 'main') }
      })()
      const conditions = [VALID.provider, VALID.drift]
      const context = {
        providerLimit: { ledger },
        baseDrift: { repoPath: repo, revertOnDispose: true }
      }
      await expect(
        withConditions(conditions, context, async (set) => {
          expect(await set.fireDue({ turn: 0 })).toEqual([])
          expect((await set.fireDue({ turn: 1 })).map((record) => record.kind)).toEqual([
            'provider-limit'
          ])
          expect(ledger.get('claude')?.reason).toBe('quota')
          expect(
            (await set.fireDue({ turn: 2, phase: 'review' })).map((record) => record.kind)
          ).toEqual(['base-drift'])
          expect(git(repo, 'rev-parse', 'main')).not.toBe(base)
          expect(await set.fireDue({ turn: 3, phase: 'review' })).toEqual([])
          throw new Error('trial failed')
        })
      ).rejects.toThrow('trial failed')
      expect(git(repo, 'rev-parse', 'main')).toBe(base)
    },
    TEST_TIMEOUT_MS
  )
})

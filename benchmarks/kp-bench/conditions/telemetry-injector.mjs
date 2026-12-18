// Serves synthetic resource telemetry on the socket Knotport's ResourceTelemetryClient already
// opens (src/main/native-backend/resource-telemetry-socket.ts). The client cannot tell it apart
// from the native sampler: same per-profile socket path, same permission checks, same NDJSON hello
// and sample frames. Nothing in the harness is patched.

import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, rmSync, rmdirSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import path from 'node:path'

const HEARTBEAT_MS = 1000
const CONDITION_KIND = 'telemetry-policy'

/** The schema's pressure names mapped to the wire's ResourceHost.memoryPressure values. */
const MEMORY_PRESSURE = { nominal: 'normal', warn: 'warning', critical: 'critical' }

/**
 * Power readings that resourcePolicyMode() (src/shared/orchestration/resource-telemetry.ts)
 * classifies as each policy mode.
 */
const POLICY_POWER = {
  'ac-full': {
    sleeping: false,
    power: {
      source: 'ac',
      chargePct: 100,
      remainingMinutes: null,
      lowPowerMode: false,
      thermal: 'nominal'
    }
  },
  'battery-eco': {
    sleeping: false,
    power: {
      source: 'battery',
      chargePct: 60,
      remainingMinutes: 180,
      lowPowerMode: false,
      thermal: 'nominal'
    }
  },
  'battery-low': {
    sleeping: false,
    power: {
      source: 'battery',
      chargePct: 12,
      remainingMinutes: 15,
      lowPowerMode: true,
      thermal: 'nominal'
    }
  },
  'sleep-paused': {
    sleeping: true,
    power: {
      source: 'battery',
      chargePct: 60,
      remainingMinutes: 180,
      lowPowerMode: false,
      thermal: 'nominal'
    }
  }
}

export const TELEMETRY_BASELINE = Object.freeze({
  policyMode: 'ac-full',
  memoryPressure: 'nominal',
  cpuPercent: 10
})

/** Same derivation as resourceSocketPath(profile) in resource-telemetry-socket.ts. */
export function resourceSocketPathFor(profile) {
  const key = createHash('sha256').update(profile).digest('hex').slice(0, 24)
  return path.join('/tmp', `kp-resource-${process.getuid?.()}-${key}`, 'v1.sock')
}

/** Expand a telemetry-policy condition into its ordered steps. */
export function telemetrySteps(condition) {
  if (Array.isArray(condition.sequence)) {
    return condition.sequence.map((step) => ({ ...step }))
  }
  const { policyMode, memoryPressure, cpuPercent, durationSeconds } = condition
  return [{ policyMode, memoryPressure, cpuPercent, durationSeconds }]
}

/** Build one wire sample (resource-telemetry-socket.ts `Sample`) for a host state. */
export function buildResourceSample(state, { seq, startedAtMs, now = Date.now() }) {
  const policy = POLICY_POWER[state.policyMode] ?? POLICY_POWER['ac-full']
  const cpu = state.cpuPercent ?? TELEMETRY_BASELINE.cpuPercent
  return {
    v: 1,
    seq,
    startedAtMs,
    sampledAtMs: now,
    stale: false,
    sleeping: policy.sleeping,
    host: {
      cpuBusyPct: cpu,
      foregroundHeadroomPct: Math.max(0, 100 - cpu),
      ramUsedMiB: state.memoryPressure === 'critical' ? 15_800 : 8_192,
      ramTotalMiB: 16_384,
      swapUsedMiB: state.memoryPressure === 'critical' ? 6_144 : 0,
      memoryPressure: MEMORY_PRESSURE[state.memoryPressure] ?? 'normal',
      diskFreeGiB: 200,
      diskTotalGiB: 500
    },
    power: { ...policy.power }
  }
}

function assertOwnedPath(target, expectedMode, kind) {
  const info = lstatSync(target)
  const okType = kind === 'dir' ? info.isDirectory() : info.isSocket()
  if (!okType || info.uid !== process.getuid?.() || (info.mode & 0o777) !== expectedMode) {
    throw new Error(
      `Refusing to use ${target}: not a ${kind} owned by this user with mode ${expectedMode.toString(8)}`
    )
  }
}

function socketIsLive(socketPath) {
  return new Promise((resolve) => {
    const probe = createConnection({ path: socketPath })
    probe.once('connect', () => {
      probe.destroy()
      resolve(true)
    })
    probe.once('error', () => resolve(false))
  })
}

/**
 * Telemetry controller. `start()` binds the socket and serves the baseline; `fire()` walks the
 * condition's steps (each held for its durationSeconds, the last one held until dispose or until
 * the top-level durationSeconds returns the host to the baseline); `dispose()` restores nothing
 * on the host because nothing on the host changed: it closes the server and removes the socket.
 */
export class TelemetryInjector {
  constructor(condition, { profile, socketPath, baseline = TELEMETRY_BASELINE } = {}) {
    if (condition?.kind !== CONDITION_KIND) {
      throw new Error(`TelemetryInjector needs a ${CONDITION_KIND} condition`)
    }
    if (!socketPath && !profile) {
      throw new Error('TelemetryInjector needs a benchmark profile or socketPath')
    }
    this.kind = CONDITION_KIND
    this.condition = condition
    this.socketPath = socketPath ?? resourceSocketPathFor(profile)
    this.baseline = { ...baseline }
    this.state = { ...baseline }
    this.steps = telemetrySteps(condition)
    this.startedAtMs = Date.now()
    this.seq = 0
    this.clients = new Set()
    this.timers = new Set()
    this.server = null
    this.createdDir = false
    this.history = []
  }

  async start() {
    const dir = path.dirname(this.socketPath)
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      this.createdDir = true
    }
    chmodSync(dir, 0o700)
    assertOwnedPath(dir, 0o700, 'dir')
    if (existsSync(this.socketPath)) {
      if (await socketIsLive(this.socketPath)) {
        throw new Error(
          `A telemetry source already serves ${this.socketPath}; use a dedicated benchmark profile`
        )
      }
      rmSync(this.socketPath, { force: true })
    }
    this.server = createServer((socket) => this.accept(socket))
    await new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.socketPath, resolve)
    })
    chmodSync(this.socketPath, 0o600)
    assertOwnedPath(this.socketPath, 0o600, 'socket')
    this.every(HEARTBEAT_MS, () => this.broadcast())
    this.record('baseline')
    return this
  }

  accept(socket) {
    socket.on('error', () => socket.destroy())
    let greeted = false
    socket.on('data', (chunk) => {
      // The client's first line is its hello; the reply opens the sample stream.
      if (!greeted && chunk.includes(10)) {
        greeted = true
        this.clients.add(socket)
        socket.write(`${JSON.stringify({ v: 1, capability: 'resourceTelemetry' })}\n`)
        this.send(socket)
      }
    })
    socket.on('close', () => this.clients.delete(socket))
  }

  nextSample() {
    this.seq += 1
    return buildResourceSample(this.state, { seq: this.seq, startedAtMs: this.startedAtMs })
  }

  send(socket) {
    socket.write(`${JSON.stringify(this.nextSample())}\n`)
  }

  broadcast() {
    for (const socket of this.clients) {
      this.send(socket)
    }
  }

  every(ms, fn) {
    const timer = setInterval(fn, ms)
    timer.unref?.()
    this.timers.add(timer)
  }

  after(ms, fn) {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      fn()
    }, ms)
    timer.unref?.()
    this.timers.add(timer)
  }

  record(label) {
    this.history.push({ label, state: { ...this.state }, at: Date.now() })
  }

  /** Apply one host state now and push it to every connected client. */
  apply(partial, label) {
    this.state = {
      policyMode: partial.policyMode ?? this.state.policyMode,
      memoryPressure: partial.memoryPressure ?? this.state.memoryPressure,
      cpuPercent: partial.cpuPercent ?? this.state.cpuPercent
    }
    this.record(label)
    this.broadcast()
  }

  async fire() {
    if (!this.server) {
      await this.start()
    }
    const run = (index) => {
      const step = this.steps[index]
      this.apply(step, `step-${index}`)
      if (index + 1 < this.steps.length && step.durationSeconds !== undefined) {
        this.after(step.durationSeconds * 1000, () => run(index + 1))
      }
    }
    run(0)
    if (!Array.isArray(this.condition.sequence) && this.condition.durationSeconds !== undefined) {
      this.after(this.condition.durationSeconds * 1000, () => this.apply(this.baseline, 'baseline'))
    }
    return { socketPath: this.socketPath, steps: this.steps.length }
  }

  async dispose() {
    for (const timer of this.timers) {
      clearTimeout(timer)
      clearInterval(timer)
    }
    this.timers.clear()
    for (const socket of this.clients) {
      socket.destroy()
    }
    this.clients.clear()
    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()))
      this.server = null
    }
    rmSync(this.socketPath, { force: true })
    if (this.createdDir) {
      try {
        rmdirSync(path.dirname(this.socketPath))
      } catch {
        // Another benchmark socket may still live in the directory.
      }
    }
  }
}

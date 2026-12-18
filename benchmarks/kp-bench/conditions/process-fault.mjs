// Deterministic process faults for benchmark children: kill (SIGKILL), terminate (SIGTERM) and
// pause/resume (SIGSTOP/SIGCONT). A fault only ever reaches a PID registered with a
// BenchmarkProcessRegistry; the runner itself, its ancestors and PID 1 are refused even if a
// caller registers them.

import { execFileSync, spawn } from 'node:child_process'

const CONDITION_KIND = 'process-fault'
const ACTION_SIGNALS = { kill: 'SIGKILL', sigkill: 'SIGKILL', sigterm: 'SIGTERM', pause: 'SIGSTOP' }
const REAP_TIMEOUT_MS = 10_000

export class ProcessFaultRefusal extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'ProcessFaultRefusal'
    this.details = details
  }
}

/** PIDs from this process up to PID 1. Faults must never reach any of them. */
export function protectedPids(startPid = process.pid) {
  const ancestry = new Set([startPid])
  if (process.platform !== 'win32') {
    let current = startPid
    for (let depth = 0; depth < 256 && current > 1; depth += 1) {
      let parent
      try {
        parent = Number(
          execFileSync('ps', ['-o', 'ppid=', '-p', String(current)], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
          }).trim()
        )
      } catch {
        break
      }
      if (!Number.isInteger(parent) || parent <= 0 || ancestry.has(parent)) {
        break
      }
      ancestry.add(parent)
      current = parent
    }
  }
  return new Set([0, 1, process.pid, process.ppid, ...ancestry])
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/**
 * The only PIDs a process fault may touch. `spawn()` starts a child in its own process group
 * (so a fault reaches its descendants too) and tracks its exit; `register()` admits a PID the
 * harness reports, such as a worker's agent process.
 */
export class BenchmarkProcessRegistry {
  constructor() {
    this.entries = new Map()
    this.protected = protectedPids()
  }

  admit(pid, label, extra) {
    if (!Number.isInteger(pid) || pid <= 1 || this.protected.has(pid)) {
      throw new ProcessFaultRefusal(`Refusing to register protected PID ${pid}`, { pid, label })
    }
    if ([...this.entries.values()].some((entry) => entry.label === label)) {
      throw new ProcessFaultRefusal(`A benchmark process is already registered as "${label}"`, {
        label
      })
    }
    const entry = { pid, label, ownGroup: false, child: null, exit: null, ...extra }
    this.entries.set(pid, entry)
    return entry
  }

  register(pid, label = `pid-${pid}`) {
    if (!isAlive(pid)) {
      throw new ProcessFaultRefusal(`PID ${pid} is not running`, { pid, label })
    }
    return this.admit(pid, label)
  }

  spawn(label, command, args = [], options = {}) {
    const child = spawn(command, args, {
      stdio: 'ignore',
      ...options,
      detached: process.platform !== 'win32'
    })
    const exited = new Promise((resolve) => {
      child.once('exit', (code, signal) => resolve({ code, signal }))
      child.once('error', (error) => resolve({ code: null, signal: null, error: error.message }))
    })
    const entry = this.admit(child.pid, label, { ownGroup: process.platform !== 'win32', child })
    entry.exit = exited
    return entry
  }

  resolve(target) {
    const entries = [...this.entries.values()]
    if (target === undefined) {
      if (entries.length !== 1) {
        throw new ProcessFaultRefusal(
          'process-fault without a target needs exactly one registered process',
          {
            registered: entries.map((entry) => entry.label)
          }
        )
      }
      return entries[0]
    }
    const byLabel = entries.find((entry) => entry.label === target)
    const byPid = /^\d+$/.test(target) ? this.entries.get(Number(target)) : undefined
    const entry = byLabel ?? byPid
    if (!entry) {
      throw new ProcessFaultRefusal(`"${target}" is not a registered benchmark process`, { target })
    }
    return entry
  }

  signal(entry, signal) {
    if (this.protected.has(entry.pid)) {
      throw new ProcessFaultRefusal(`Refusing to signal protected PID ${entry.pid}`, {
        pid: entry.pid
      })
    }
    try {
      process.kill(entry.ownGroup ? -entry.pid : entry.pid, signal)
      return true
    } catch (error) {
      if (error.code === 'ESRCH') {
        return false
      }
      throw error
    }
  }

  /** Wait for a spawned child to be reaped; for registered PIDs, poll until it is gone. */
  async waitForExit(entry, timeoutMs = REAP_TIMEOUT_MS) {
    const deadline = Date.now() + timeoutMs
    if (entry.exit) {
      const timeout = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs)
        timer.unref?.()
      })
      return Promise.race([entry.exit, timeout])
    }
    while (Date.now() < deadline) {
      if (!isAlive(entry.pid)) {
        return { code: null, signal: null }
      }
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    return null
  }

  /** Resume anything paused and kill every child this registry spawned, then reap them. */
  async dispose() {
    for (const entry of this.entries.values()) {
      if (!entry.child) {
        continue
      }
      this.signal(entry, 'SIGCONT')
      this.signal(entry, 'SIGKILL')
      await this.waitForExit(entry)
    }
    this.entries.clear()
  }
}

/**
 * Process-fault controller. kill/sigkill/sigterm wait until the target is reaped; pause holds
 * SIGSTOP for durationSeconds (or until dispose) and then sends SIGCONT.
 */
export class ProcessFaultController {
  constructor(condition, { registry } = {}) {
    if (condition?.kind !== CONDITION_KIND) {
      throw new Error(`ProcessFaultController needs a ${CONDITION_KIND} condition`)
    }
    if (!(registry instanceof BenchmarkProcessRegistry)) {
      throw new Error('ProcessFaultController needs a BenchmarkProcessRegistry')
    }
    if (process.platform === 'win32' && condition.action === 'pause') {
      throw new ProcessFaultRefusal('pause needs POSIX job-control signals', {
        action: condition.action
      })
    }
    this.kind = CONDITION_KIND
    this.condition = condition
    this.registry = registry
    this.paused = null
    this.resumeTimer = null
  }

  async fire() {
    const entry = this.registry.resolve(this.condition.target)
    const signal = ACTION_SIGNALS[this.condition.action]
    const delivered = this.registry.signal(entry, signal)
    if (this.condition.action === 'pause') {
      this.paused = entry
      if (this.condition.durationSeconds !== undefined) {
        await new Promise((resolve) => {
          this.resumeTimer = setTimeout(resolve, this.condition.durationSeconds * 1000)
        })
        this.resume()
      }
      return {
        pid: entry.pid,
        label: entry.label,
        signal,
        delivered,
        resumed: this.paused === null
      }
    }
    const exit = delivered ? await this.registry.waitForExit(entry) : null
    return { pid: entry.pid, label: entry.label, signal, delivered, exit, reaped: exit !== null }
  }

  resume() {
    if (this.paused) {
      this.registry.signal(this.paused, 'SIGCONT')
      this.paused = null
    }
  }

  async dispose() {
    clearTimeout(this.resumeTimer)
    this.resume()
  }
}

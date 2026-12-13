import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { RUST_DAEMON_BIN_ENV_VAR } from './rust-backend-flags'
import { resolveRustDaemonBinaryPath } from './rust-daemon-binary'
import {
  createAbortError,
  notifyRustDaemonDisconnect,
  RustDaemonFrameLedger
} from './rust-daemon-framing'
import { stopRustDaemonProcess } from './rust-daemon-process'
import type { RustDaemonRequestOptions } from './rust-daemon-types'

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000
const CRASH_COOLDOWN_MS = 5_000
const MAX_CONSECUTIVE_CRASHES = 3

class RustDaemonClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private activeBinaryPath: string | null = null
  private activeEnvKey: string | null = null
  private readonly ledger = new RustDaemonFrameLedger()
  private shuttingDown = false
  private consecutiveCrashes = 0
  private cooldownUntilMs = 0
  private exitHookRegistered = false
  private startPromise: Promise<ChildProcessWithoutNullStreams | null> | null = null
  private shutdownPromise: Promise<void> | null = null

  private currentEnvKey(): string {
    return `${process.env[RUST_DAEMON_BIN_ENV_VAR]?.trim() ?? ''}|${process.env.CARGO_TARGET_DIR?.trim() ?? ''}`
  }

  private isChildAlive(
    proc: ChildProcessWithoutNullStreams | null
  ): proc is ChildProcessWithoutNullStreams {
    return (
      proc !== null &&
      proc.exitCode === null &&
      proc.signalCode === null &&
      !proc.killed &&
      proc.stdin.writable
    )
  }

  private ensureProcessExitHook(): void {
    if (this.exitHookRegistered) {
      return
    }
    this.exitHookRegistered = true
    process.once('exit', () => {
      const proc = this.child
      this.child = null
      this.activeBinaryPath = null
      this.activeEnvKey = null
      if (!proc || proc.killed || proc.exitCode !== null) {
        return
      }
      try {
        proc.kill('SIGTERM')
      } catch {
        // Best-effort cleanup on synchronous process exit.
      }
    })
  }

  private detachAndStopChild(proc: ChildProcessWithoutNullStreams, reason: string): void {
    if (this.child === proc) {
      this.child = null
      this.activeBinaryPath = null
      this.activeEnvKey = null
      this.ledger.rejectAll(new Error(reason))
      notifyRustDaemonDisconnect()
    }
    void stopRustDaemonProcess(proc)
  }

  private ensureProcess(): Promise<ChildProcessWithoutNullStreams | null> {
    if (this.shuttingDown || Date.now() < this.cooldownUntilMs) {
      return Promise.resolve(null)
    }
    const envKey = this.currentEnvKey()
    // Fast path: reuse running daemon without touching the filesystem on every RPC call.
    if (this.isChildAlive(this.child) && this.activeEnvKey === envKey) {
      return Promise.resolve(this.child)
    }
    // Single-flight spawn deduplication so concurrent startup calls never spawn duplicate daemons.
    if (this.startPromise) {
      return this.startPromise
    }
    this.startPromise = this.startProcessLocked(envKey).finally(() => {
      this.startPromise = null
    })
    return this.startPromise
  }

  private async startProcessLocked(envKey: string): Promise<ChildProcessWithoutNullStreams | null> {
    if (this.shuttingDown || Date.now() < this.cooldownUntilMs) {
      return null
    }
    const binaryPath = await resolveRustDaemonBinaryPath()
    if (this.shuttingDown || Date.now() < this.cooldownUntilMs) {
      return null
    }
    if (!binaryPath) {
      if (this.child) {
        this.detachAndStopChild(this.child, 'knotportd-rs binary became unavailable')
      }
      return null
    }
    if (this.isChildAlive(this.child)) {
      if (this.activeBinaryPath === binaryPath) {
        this.activeEnvKey = envKey
        return this.child
      }
      this.detachAndStopChild(this.child, 'knotportd-rs binary path changed')
    } else if (this.child) {
      this.detachAndStopChild(this.child, 'knotportd-rs process no longer writable')
    }

    this.ensureProcessExitHook()
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawn(binaryPath, ['serve'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env }
      })
    } catch {
      this.noteFailure()
      return null
    }

    if (this.shuttingDown) {
      void stopRustDaemonProcess(proc)
      return null
    }

    this.child = proc
    this.activeBinaryPath = binaryPath
    this.activeEnvKey = envKey
    this.ledger.resetBuffer()
    this.attachChildListeners(proc)
    return proc
  }

  private attachChildListeners(proc: ChildProcessWithoutNullStreams): void {
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      if (this.child !== proc) {
        return
      }
      const ok = this.ledger.pushChunk(chunk, () => {
        this.consecutiveCrashes = 0
      })
      if (!ok) {
        this.noteFailure()
        this.detachAndStopChild(proc, 'knotportd-rs stdout frame exceeded max buffer')
      }
    })
    proc.stderr.on('data', () => {
      // Drain stderr so the child never blocks on a full OS pipe buffer.
    })
    proc.stdin.on('error', () => {
      // Ignore EPIPE when the daemon exits during a write; exit handler rejects pending requests.
    })
    proc.once('error', () => {
      if (this.child === proc) {
        this.noteFailure()
        this.detachAndStopChild(proc, 'knotportd-rs process error')
      }
    })
    proc.once('exit', () => {
      if (this.child === proc) {
        this.child = null
        this.activeBinaryPath = null
        this.activeEnvKey = null
        if (!this.shuttingDown) {
          this.noteFailure()
        }
        this.ledger.rejectAll(new Error('knotportd-rs exited unexpectedly'))
        notifyRustDaemonDisconnect()
      }
    })
  }

  private noteFailure(): void {
    this.consecutiveCrashes += 1
    if (this.consecutiveCrashes >= MAX_CONSECUTIVE_CRASHES) {
      this.cooldownUntilMs = Date.now() + CRASH_COOLDOWN_MS
    }
  }

  async request<T>(
    payload: Record<string, unknown>,
    options: RustDaemonRequestOptions = {}
  ): Promise<T | null> {
    if (options.signal?.aborted) {
      throw createAbortError()
    }
    const proc = await this.ensureProcess()
    if (options.signal?.aborted) {
      throw createAbortError()
    }
    if (!proc || !proc.stdin.writable) {
      return null
    }

    const id = this.ledger.allocateId()
    const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    const frame = `${JSON.stringify({ ...payload, id })}\n`

    try {
      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.ledger.cancel(id, new Error(`knotportd-rs request timed out after ${timeoutMs}ms`))
        }, timeoutMs)
        timer.unref?.()

        let cleanupAbort: (() => void) | undefined
        if (options.signal) {
          const onAbort = () => this.ledger.cancel(id, createAbortError())
          options.signal.addEventListener('abort', onAbort, { once: true })
          cleanupAbort = () => options.signal?.removeEventListener('abort', onAbort)
        }

        this.ledger.register(id, {
          resolve: (value) => resolve(value as T),
          reject,
          timer,
          cleanupAbort
        })

        proc.stdin.write(frame, (writeError) => {
          if (writeError) {
            this.ledger.cancel(id, writeError)
          }
        })
      })
    } catch (error) {
      if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw error
      }
      return null
    }
  }

  shutdown(): Promise<void> {
    this.shuttingDown = true
    this.ledger.rejectAll(new Error('knotportd-rs shutting down'))
    if (this.shutdownPromise) {
      return this.shutdownPromise
    }
    const inFlightStart = this.startPromise
    const proc = this.child
    this.child = null
    this.activeBinaryPath = null
    this.activeEnvKey = null
    if (!proc && !inFlightStart) {
      return Promise.resolve()
    }
    this.shutdownPromise = (async () => {
      const started = inFlightStart ? await inFlightStart.catch(() => null) : null
      const targets = new Set<ChildProcessWithoutNullStreams>()
      if (proc) {
        targets.add(proc)
      }
      if (started) {
        targets.add(started)
      }
      if (this.child) {
        targets.add(this.child)
        this.child = null
        this.activeBinaryPath = null
        this.activeEnvKey = null
      }
      await Promise.all([...targets].map((target) => stopRustDaemonProcess(target)))
    })().finally(() => {
      this.shutdownPromise = null
    })
    return this.shutdownPromise
  }

  async resetForTests(): Promise<void> {
    await this.shutdown()
    this.shuttingDown = false
    this.consecutiveCrashes = 0
    this.cooldownUntilMs = 0
    this.ledger.resetBuffer()
  }

  isRunning(): boolean {
    return this.isChildAlive(this.child)
  }

  getDiagnostics(): { running: boolean; pid: number | null; pendingCount: number } {
    const proc = this.child
    const running = this.isChildAlive(proc)
    return {
      running,
      pid: running ? (proc.pid ?? null) : null,
      pendingCount: this.ledger.pendingCount
    }
  }
}

const singletonClient = new RustDaemonClient()

export function requestRustDaemon<T>(
  payload: Record<string, unknown>,
  options?: RustDaemonRequestOptions
): Promise<T | null> {
  return singletonClient.request<T>(payload, options)
}

export function isRustDaemonRunning(): boolean {
  return singletonClient.isRunning()
}

export function getRustDaemonDiagnostics(): {
  running: boolean
  pid: number | null
  pendingCount: number
} {
  return singletonClient.getDiagnostics()
}

export function shutdownRustDaemonClient(): Promise<void> {
  return singletonClient.shutdown()
}

export function resetRustDaemonClientForTests(): Promise<void> {
  return singletonClient.resetForTests()
}

// Child process spawn, startup ready-line parsing, and graceful shutdown helpers for `knotport-guard proxy`.
import { spawn, type ChildProcess } from 'node:child_process'
import { chmod, lstat } from 'node:fs/promises'
import {
  ensurePrivateParentDir,
  removeStaleSocket,
  resolveDefaultControlSocketPath,
  sendControlSocketCommand,
  type EgressProxyStartOptions,
  type StartupReadyPayload
} from './egress-proxy-control'
import { resolveKnotportGuardBinaryAsync } from './knotport-guard-binary'

const DEFAULT_STARTUP_TIMEOUT_MS = 5_000
const DEFAULT_SHUTDOWN_GRACE_MS = 1_500
const SIGTERM_SHUTDOWN_GRACE_MS = 500
const SIGKILL_REAP_WAIT_MS = 500

export type SocketIdentity = {
  dev: number
  ino: number
}

export type SpawnedProxyProcess = {
  child: ChildProcess
  port: number
  pid: number | null
  controlSocketPath: string
  socketIdentity: SocketIdentity | null
}

export async function captureSocketIdentity(socketPath: string): Promise<SocketIdentity | null> {
  try {
    const stats = await lstat(socketPath)
    return { dev: stats.dev, ino: stats.ino }
  } catch {
    return null
  }
}

export async function removeSocketIfOwned(
  socketPath: string,
  expected?: SocketIdentity | null
): Promise<void> {
  if (!expected) {
    await removeStaleSocket(socketPath)
    return
  }
  const current = await captureSocketIdentity(socketPath)
  if (!current || current.dev !== expected.dev || current.ino !== expected.ino) {
    return
  }
  await removeStaleSocket(socketPath)
}

export function buildEgressProxySpawnArgs(
  options: EgressProxyStartOptions,
  socketPath: string,
  parentPid = process.pid
): string[] {
  const args = [
    'proxy',
    '--port',
    String(options.port ?? 0),
    '--control-socket',
    socketPath,
    '--parent-pid',
    String(parentPid)
  ]
  for (const domain of options.allowDomains ?? []) {
    const trimmed = domain.trim()
    if (trimmed) {
      args.push('--allow-domain', trimmed)
    }
  }
  return args
}

function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      timer.unref?.()
    })
  ])
}

export function forceKillChildProcess(child: ChildProcess): void {
  try {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
  } catch {
    // Process already exited.
  }
}

export function waitForProxyReadyLine(
  child: ChildProcess,
  timeoutMs: number
): Promise<{ payload: StartupReadyPayload | null; reason?: string }> {
  return new Promise((resolve) => {
    let settled = false
    let stdoutBuf = ''
    let stderrBuf = ''

    const finish = (payload: StartupReadyPayload | null, reason?: string): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.stdout?.removeListener('data', onStdout)
      child.stderr?.removeListener('data', onStderr)
      child.removeListener('error', onError)
      child.removeListener('exit', onExit)
      resolve({ payload, reason })
    }

    const timer = setTimeout(() => {
      finish(null, `startup-timeout:${stderrBuf.trim() || 'no ready line'}`)
    }, timeoutMs)
    timer.unref?.()

    const onStdout = (chunk: Buffer | string): void => {
      stdoutBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      const newlineIdx = stdoutBuf.indexOf('\n')
      if (newlineIdx === -1) {
        return
      }
      const firstLine = stdoutBuf.slice(0, newlineIdx).trim()
      try {
        const parsed = JSON.parse(firstLine) as Partial<StartupReadyPayload>
        if (parsed.ready === true && typeof parsed.port === 'number' && parsed.port > 0) {
          finish({
            ready: true,
            port: parsed.port,
            controlSocket: typeof parsed.controlSocket === 'string' ? parsed.controlSocket : '',
            pid: typeof parsed.pid === 'number' ? parsed.pid : (child.pid ?? 0)
          })
          return
        }
        finish(null, `invalid-ready-payload:${firstLine}`)
      } catch {
        finish(null, `malformed-ready-line:${firstLine}`)
      }
    }

    const onStderr = (chunk: Buffer | string): void => {
      if (stderrBuf.length < 2048) {
        stderrBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      }
    }

    const onError = (error: Error): void => finish(null, `spawn-error:${error.message}`)
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      finish(
        null,
        `exited-before-ready:code=${code ?? 'null'},signal=${signal ?? 'null'}:${stderrBuf.trim()}`
      )
    }

    child.stdout?.on('data', onStdout)
    child.stderr?.on('data', onStderr)
    child.once('error', onError)
    child.once('exit', onExit)
  })
}

export async function spawnEgressProxyProcess(
  options: EgressProxyStartOptions
): Promise<{ ok: true; spawned: SpawnedProxyProcess } | { ok: false; reason: string }> {
  if (process.platform === 'win32') {
    return { ok: false, reason: 'unsupported-platform' }
  }
  const binaryPath = await resolveKnotportGuardBinaryAsync({ binaryPath: options.binaryPath })
  if (!binaryPath) {
    return { ok: false, reason: 'binary-unavailable' }
  }
  const socketPath =
    options.controlSocketPath?.trim() || resolveDefaultControlSocketPath(options.userDataDir)
  try {
    await ensurePrivateParentDir(socketPath)
    await removeStaleSocket(socketPath)
  } catch (error) {
    return {
      ok: false,
      reason: `socket-dir-error:${error instanceof Error ? error.message : String(error)}`
    }
  }
  const args = buildEgressProxySpawnArgs(options, socketPath, process.pid)
  let child: ChildProcess
  try {
    // Keep stdin piped and open for the parent's lifetime so the OS delivers immediate EOF on crash/SIGKILL.
    child = spawn(binaryPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  } catch (error) {
    return {
      ok: false,
      reason: `spawn-failed:${error instanceof Error ? error.message : String(error)}`
    }
  }
  child.stdin?.on('error', () => undefined)
  const { payload: ready, reason } = await waitForProxyReadyLine(
    child,
    options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS
  )
  if (!ready) {
    forceKillChildProcess(child)
    await removeStaleSocket(socketPath)
    return { ok: false, reason: reason ?? 'startup-failed' }
  }
  child.stdout?.resume()
  child.stderr?.resume()
  try {
    await chmod(socketPath, 0o600)
  } catch {
    // Rust daemon already applies 0o600 immediately after bind.
  }
  const socketIdentity = await captureSocketIdentity(socketPath)
  return {
    ok: true,
    spawned: {
      child,
      port: ready.port,
      pid: ready.pid ?? child.pid ?? null,
      controlSocketPath: socketPath,
      socketIdentity
    }
  }
}

export async function stopEgressProxyProcess(
  child: ChildProcess | null,
  socketPath: string | null,
  socketIdentity?: SocketIdentity | null
): Promise<void> {
  if (!child) {
    if (socketPath) {
      await removeSocketIfOwned(socketPath, socketIdentity)
    }
    return
  }
  const exitPromise = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve()
      return
    }
    child.once('exit', () => resolve())
  })
  if (socketPath) {
    await sendControlSocketCommand(socketPath, { op: 'shutdown' }, 800).catch(() => undefined)
  }
  try {
    child.stdin?.end()
  } catch {
    // Ignore already-closed stdin.
  }
  const exitedCleanly = await waitWithTimeout(exitPromise, DEFAULT_SHUTDOWN_GRACE_MS)
  if (!exitedCleanly && child.exitCode === null && child.signalCode === null) {
    try {
      child.kill('SIGTERM')
    } catch {
      // Ignore if already exited.
    }
    if (!(await waitWithTimeout(exitPromise, SIGTERM_SHUTDOWN_GRACE_MS))) {
      forceKillChildProcess(child)
      await waitWithTimeout(exitPromise, SIGKILL_REAP_WAIT_MS)
    }
  }
  if (socketPath) {
    await removeSocketIfOwned(socketPath, socketIdentity)
  }
}

export function registerEgressProxyExitCleanup(
  getState: () => { child: ChildProcess | null; socketPath: string | null }
): void {
  process.once('exit', () => {
    const { child } = getState()
    try {
      child?.stdin?.destroy()
    } catch {
      // Ignore already-closed stdin.
    }
    try {
      child?.kill('SIGTERM')
    } catch {
      // Process already exited.
    }
  })
}

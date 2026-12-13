import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { KnotportEgressProxyDaemon } from './egress-proxy-daemon'
import {
  buildEgressProxySpawnArgs,
  spawnEgressProxyProcess,
  stopEgressProxyProcess
} from './egress-proxy-process'
import { resolveKnotportGuardBinary } from './knotport-guard-binary'

const tempDirs: string[] = []
const cleanupPids = new Set<number>()
const cleanupChildren: ChildProcess[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function waitUntilPidExits(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return !isProcessAlive(pid)
}

async function spawnNodeParentWithGuard(options: {
  guardBinary: string
  socketPath: string
  stdinMode: 'pipe' | 'ignore'
}): Promise<{ parent: ChildProcess; guardPid: number }> {
  const script = `
    const { spawn } = require('node:child_process');
    const [bin, sock, stdinMode] = process.argv.slice(1);
    const args = ['proxy', '--port', '0', '--control-socket', sock, '--parent-pid', String(process.pid)];
    const child = spawn(bin, args, { stdio: [stdinMode, 'pipe', 'pipe'], windowsHide: true });
    child.stdin?.on('error', () => {});
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const idx = buf.indexOf('\\n');
      if (idx !== -1) {
        process.stdout.write(buf.slice(0, idx + 1));
      }
    });
    setInterval(() => {}, 60_000);
  `
  const parent = spawn(
    process.execPath,
    ['-e', script, options.guardBinary, options.socketPath, options.stdinMode],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }
  )
  cleanupChildren.push(parent)

  const readyLine = await new Promise<string>((resolve, reject) => {
    let buf = ''
    let stderr = ''
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for child spawner ready line: ${stderr}`))
    }, 5_000)
    timer.unref?.()
    parent.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8')
      const idx = buf.indexOf('\n')
      if (idx !== -1) {
        clearTimeout(timer)
        resolve(buf.slice(0, idx).trim())
      }
    })
    parent.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    parent.once('exit', (code, signal) => {
      clearTimeout(timer)
      reject(new Error(`Child spawner exited early (code=${code}, signal=${signal}): ${stderr}`))
    })
  })

  const parsed = JSON.parse(readyLine) as { ready?: boolean; pid?: number }
  expect(parsed.ready).toBe(true)
  expect(typeof parsed.pid).toBe('number')
  const guardPid = parsed.pid!
  cleanupPids.add(guardPid)
  return { parent, guardPid }
}

afterEach(async () => {
  while (cleanupChildren.length > 0) {
    const child = cleanupChildren.pop()!
    try {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL')
      }
    } catch {
      // Already exited.
    }
  }
  for (const pid of cleanupPids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already exited.
    }
  }
  cleanupPids.clear()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('egress-proxy-process orphan prevention invariants', () => {
  const guardBinary = resolveKnotportGuardBinary()
  const runUnixLive = process.platform !== 'win32' && Boolean(guardBinary)

  it('includes --parent-pid and trimmed --allow-domain flags in spawn args', () => {
    const args = buildEgressProxySpawnArgs(
      { port: 8123, allowDomains: [' api.example.com ', '', 'docs.example.com'] },
      '/tmp/test-proxy.sock',
      42424
    )
    expect(args).toEqual([
      'proxy',
      '--port',
      '8123',
      '--control-socket',
      '/tmp/test-proxy.sock',
      '--parent-pid',
      '42424',
      '--allow-domain',
      'api.example.com',
      '--allow-domain',
      'docs.example.com'
    ])
  })

  it.runIf(runUnixLive)(
    'spawns knotport-guard with piped stdin and --parent-pid, and stopEgressProxyProcess reaps with 0 alive PIDs',
    async () => {
      const root = makeTempDir('kpg-proc-stop-')
      const controlSocketPath = join(root, 'proxy.sock')

      const result = await spawnEgressProxyProcess({
        controlSocketPath,
        port: 0,
        binaryPath: guardBinary
      })
      expect(result.ok).toBe(true)
      if (!result.ok) {
        return
      }

      const { child, pid, socketIdentity } = result.spawned
      expect(pid).toBeGreaterThan(0)
      cleanupPids.add(pid!)
      expect(child.stdin).not.toBeNull()
      expect(child.stdin?.writable).toBe(true)
      expect(child.spawnargs).toContain('--parent-pid')
      expect(child.spawnargs).toContain(String(process.pid))
      expect(socketIdentity).not.toBeNull()
      expect(existsSync(controlSocketPath)).toBe(true)

      await stopEgressProxyProcess(child, controlSocketPath, socketIdentity)
      expect(isProcessAlive(pid!)).toBe(false)
      expect(existsSync(controlSocketPath)).toBe(false)
    }
  )

  it.runIf(runUnixLive)(
    'leaves 0 surviving knotport-guard processes when parent Node process receives SIGKILL (piped stdin + --parent-pid)',
    async () => {
      const root = makeTempDir('kpg-sigkill-pipe-')
      const socketPath = join(root, 'proxy.sock')

      const { parent, guardPid } = await spawnNodeParentWithGuard({
        guardBinary: guardBinary!,
        socketPath,
        stdinMode: 'pipe'
      })
      expect(isProcessAlive(guardPid)).toBe(true)
      expect(existsSync(socketPath)).toBe(true)

      const parentExited = new Promise<void>((resolve) => parent.once('exit', () => resolve()))
      const killedAt = performance.now()
      parent.kill('SIGKILL')
      await parentExited

      const guardExited = await waitUntilPidExits(guardPid, 1_500)
      expect(guardExited).toBe(true)
      expect(performance.now() - killedAt).toBeLessThan(1_500)
      expect(isProcessAlive(guardPid)).toBe(false)
      expect(existsSync(socketPath)).toBe(false)
    }
  )

  it.runIf(runUnixLive)(
    'leaves 0 surviving knotport-guard processes on parent SIGKILL even when stdin is ignored (/dev/null)',
    async () => {
      const root = makeTempDir('kpg-sigkill-kqueue-')
      const socketPath = join(root, 'proxy.sock')

      const { parent, guardPid } = await spawnNodeParentWithGuard({
        guardBinary: guardBinary!,
        socketPath,
        stdinMode: 'ignore'
      })
      expect(isProcessAlive(guardPid)).toBe(true)
      expect(existsSync(socketPath)).toBe(true)

      const parentExited = new Promise<void>((resolve) => parent.once('exit', () => resolve()))
      const killedAt = performance.now()
      parent.kill('SIGKILL')
      await parentExited

      const guardExited = await waitUntilPidExits(guardPid, 1_500)
      expect(guardExited).toBe(true)
      expect(performance.now() - killedAt).toBeLessThan(1_500)
      expect(isProcessAlive(guardPid)).toBe(false)
      expect(existsSync(socketPath)).toBe(false)
    }
  )

  it.runIf(runUnixLive)(
    'stops an in-flight daemon spawn cleanly when shutdown() races with start() and preserves replaced sockets',
    async () => {
      const root = makeTempDir('kpg-race-shutdown-')
      const controlSocketPath = join(root, 'proxy.sock')

      const daemon = new KnotportEgressProxyDaemon()
      const startPromise = daemon.start({
        controlSocketPath,
        port: 0,
        pollIntervalMs: 0,
        binaryPath: guardBinary
      })
      await daemon.shutdown()
      const status = await startPromise
      expect(status.running).toBe(false)
      expect(daemon.isRunning()).toBe(false)
      expect(existsSync(controlSocketPath)).toBe(false)

      // Also verify stopEgressProxyProcess does not remove a socket replaced by a newer instance.
      const fresh = await spawnEgressProxyProcess({
        controlSocketPath,
        port: 0,
        binaryPath: guardBinary
      })
      expect(fresh.ok).toBe(true)
      if (!fresh.ok) {
        return
      }
      cleanupPids.add(fresh.spawned.pid!)
      rmSync(controlSocketPath, { force: true })
      writeFileSync(controlSocketPath, 'replacement-socket')

      await stopEgressProxyProcess(
        fresh.spawned.child,
        controlSocketPath,
        fresh.spawned.socketIdentity
      )
      expect(isProcessAlive(fresh.spawned.pid!)).toBe(false)
      expect(existsSync(controlSocketPath)).toBe(true)
    }
  )
})

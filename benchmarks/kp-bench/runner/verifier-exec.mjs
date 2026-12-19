// Runs a materialized verifier as an isolated child process: scrubbed environment, its own
// process group, a hard timeout that kills the whole tree, and an optional knotport-guard
// read-only sandbox when the host provides one.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { VerifierRefusalError } from './verifier-checkout.mjs'

export const SANDBOX_MODES = ['auto', 'none', 'guard']
const OUTPUT_TAIL_BYTES = 64 * 1024
const KILL_GRACE_MS = 2000
// Only locale, timezone and the variables a process needs to start are passed through. Proxy
// settings, tokens, NODE_OPTIONS and every other inherited variable are dropped.
const ENV_PASSTHROUGH = [
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'SYSTEMROOT',
  'SystemRoot',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  // Needed only when the runner itself runs on Electron's bundled Node.
  'ELECTRON_RUN_AS_NODE'
]

/**
 * Build the verifier environment from an allowlist; HOME and temp dirs point into the sandbox.
 */
export function buildVerifierEnv(sourceEnv, { homeDir, tmpDir }) {
  const env = {}
  for (const name of ENV_PASSTHROUGH) {
    if (typeof sourceEnv[name] === 'string') {
      env[name] = sourceEnv[name]
    }
  }
  env.HOME = homeDir
  env.USERPROFILE = homeDir
  env.TMPDIR = tmpDir
  env.TEMP = tmpDir
  env.TMP = tmpDir
  env.NO_COLOR = '1'
  env.KPBENCH_VERIFIER_ISOLATED = '1'
  return env
}

function isExecutableFile(filePath) {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

/**
 * Pick the execution driver. `auto` uses knotport-guard only when KNOTPORT_GUARD_BIN names an
 * existing binary, so plain macOS/Linux Node hosts stay deterministic with the `none` driver.
 */
export function resolveSandboxDriver(mode = 'auto', env = process.env) {
  if (!SANDBOX_MODES.includes(mode)) {
    throw new VerifierRefusalError(
      'invalid_argument',
      `--sandbox must be one of ${SANDBOX_MODES.join(', ')}`,
      { sandbox: mode }
    )
  }
  const guardBin = env.KNOTPORT_GUARD_BIN?.trim()
  const guardAvailable = Boolean(guardBin) && isExecutableFile(guardBin)
  if (mode === 'guard' && !guardAvailable) {
    throw new VerifierRefusalError(
      'sandbox_unavailable',
      'The guard sandbox was requested but KNOTPORT_GUARD_BIN does not name a knotport-guard binary',
      { sandbox: mode }
    )
  }
  if (mode === 'none' || !guardAvailable) {
    return { kind: 'none' }
  }
  return { kind: 'guard', guardBin }
}

/**
 * Wrap a command in `knotport-guard exec` with the read-only sandbox profile. Every root is
 * readable; only the sandbox scratch directories may be written.
 */
export function wrapWithGuard(
  driver,
  { program, args, cwd, readableRoots, homeDir, envAllowlist }
) {
  const policy = {
    profile: 'read-only',
    readable_roots: [...new Set(readableRoots)],
    home_dir: homeDir,
    allow_localhost_dev_ports: false,
    env_allowlist: envAllowlist
  }
  return {
    program: driver.guardBin,
    args: ['exec', '--policy-json', JSON.stringify(policy), '--cwd', cwd, '--', program, ...args]
  }
}

function appendTail(previous, chunk) {
  const combined = previous + chunk.toString('utf8')
  return combined.length > OUTPUT_TAIL_BYTES ? combined.slice(-OUTPUT_TAIL_BYTES) : combined
}

function killTree(child, signal) {
  if (child.pid === undefined) {
    return
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {
    // The group is already gone.
  }
}

/**
 * Spawn the verifier in its own process group and resolve once it exits. On timeout the whole
 * group gets SIGTERM, then SIGKILL after a short grace period; stray descendants are reaped after
 * a normal exit too.
 */
export function runIsolatedProcess({ program, args, cwd, env, timeoutMs }) {
  const startedAt = Date.now()
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      cwd,
      env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let spawnError = null
    let graceTimer = null
    child.stdout.on('data', (chunk) => {
      stdout = appendTail(stdout, chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr = appendTail(stderr, chunk)
    })
    const timeoutTimer = setTimeout(() => {
      timedOut = true
      killTree(child, 'SIGTERM')
      graceTimer = setTimeout(() => killTree(child, 'SIGKILL'), KILL_GRACE_MS)
    }, timeoutMs)
    child.on('error', (error) => {
      spawnError = error
    })
    // Reap descendants as soon as the verifier exits so none can hold the output pipes open.
    child.on('exit', () => killTree(child, 'SIGKILL'))
    child.on('close', (code, signal) => {
      clearTimeout(timeoutTimer)
      clearTimeout(graceTimer)
      killTree(child, 'SIGKILL')
      resolve({
        code,
        signal,
        timedOut,
        stdout,
        stderr: spawnError ? `${stderr}${spawnError.message}` : stderr,
        durationMs: Date.now() - startedAt
      })
    })
  })
}

/**
 * Resolve the Node binary used to run verifiers: the runner's own runtime.
 */
export function resolveNodeProgram() {
  const program = process.execPath
  if (!existsSync(program)) {
    throw new VerifierRefusalError('node_unavailable', `Node runtime not found: ${program}`, {})
  }
  return path.resolve(program)
}

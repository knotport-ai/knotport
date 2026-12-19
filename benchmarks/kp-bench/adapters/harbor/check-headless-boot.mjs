#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

export const DEFAULT_TIMEOUT_MS = 30_000
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000
export const DEFAULT_BIND_HOST = '127.0.0.1'

const DISPLAY_ENV_KEYS = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY']
const PACKAGED_SLOT_MARKERS = ['.runtime-node', '.server-target', '.version']

export function buildHeadlessLaunchEnv(baseEnv, userDataDir) {
  const env = { ...baseEnv }
  for (const key of DISPLAY_ENV_KEYS) {
    delete env[key]
  }
  env.KNOTPORT_USER_DATA = userDataDir
  return env
}

export function buildKnotportdArgs({
  port = 0,
  bind = DEFAULT_BIND_HOST,
  noPairing = true,
  json = true
} = {}) {
  const args = ['--port', String(port), '--bind', bind]
  if (noPairing) {
    args.push('--no-pairing')
  }
  if (json) {
    args.push('--json')
  }
  return args
}

export function parseReadyLine(output) {
  for (const line of output.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && parsed.type === 'knotport_server_ready' && parsed.schemaVersion === 1) {
        return parsed
      }
    } catch {
      // Ignore partial or non-JSON lines while streaming stdout.
    }
  }
  return null
}

export function validateReadyPayload(payload) {
  if (!payload || payload.type !== 'knotport_server_ready' || payload.schemaVersion !== 1) {
    throw new Error('Missing knotport_server_ready schemaVersion 1 payload')
  }
  if (typeof payload.runtimeId !== 'string' || payload.runtimeId.length === 0) {
    throw new Error('Readiness payload is missing runtimeId')
  }
  if (
    typeof payload.boundEndpoint !== 'string' ||
    !payload.boundEndpoint.startsWith(`ws://${DEFAULT_BIND_HOST}:`)
  ) {
    throw new Error(`Unexpected boundEndpoint: ${String(payload.boundEndpoint)}`)
  }
  const nodeVersion = payload.health?.nodeVersion
  const nodeMajor =
    typeof nodeVersion === 'string'
      ? Number.parseInt(nodeVersion.split('.')[0] ?? '', 10)
      : Number.NaN
  if (!Number.isInteger(nodeMajor) || nodeMajor < 24) {
    throw new Error(`Expected knotportd Node >= 24, got ${String(nodeVersion)}`)
  }
  const terminalDaemon = payload.health?.terminalDaemon
  if (terminalDaemon?.state !== 'live' || terminalDaemon?.selfTest?.ok !== true) {
    throw new Error(
      `Terminal daemon is not healthy: state=${String(terminalDaemon?.state)} selfTest=${JSON.stringify(terminalDaemon?.selfTest ?? null)}`
    )
  }
  return {
    runtimeId: payload.runtimeId,
    boundEndpoint: payload.boundEndpoint,
    nodeVersion,
    platform: payload.health?.platform ?? null,
    arch: payload.health?.arch ?? null,
    terminalDaemonState: terminalDaemon.state,
    terminalDaemonCoverage: terminalDaemon.selfTest.coverage ?? null,
    profileStateBackend: payload.health?.profileStateAuthority?.backend ?? null
  }
}

export function resolveDefaultRuntimePaths(repoRoot) {
  const outDir = resolve(repoRoot, 'out')
  const entryPath = join(outDir, 'knotportd', 'knotportd-server.js')
  const runtimesDir = join(outDir, 'runtimes')
  let nodePath = process.execPath
  if (existsSync(runtimesDir)) {
    const runtimeDirs = readdirSync(runtimesDir)
      .filter((name) => name.startsWith('node-'))
      .sort()
    for (const dir of runtimeDirs) {
      const candidate = join(runtimesDir, dir, 'bin', 'node')
      if (existsSync(candidate)) {
        nodePath = candidate
        break
      }
    }
  }
  return { nodePath, entryPath }
}

export function parseCliArgs(argv) {
  const parsed = {
    entryPath: null,
    nodePath: null,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    unpackaged: false,
    help: false
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      parsed.help = true
    } else if (arg === '--unpackaged') {
      parsed.unpackaged = true
    } else if (arg === '--entry') {
      const value = argv[index + 1]
      if (!value) {
        throw new Error('--entry requires a path')
      }
      parsed.entryPath = resolve(value)
      index += 1
    } else if (arg === '--node') {
      const value = argv[index + 1]
      if (!value) {
        throw new Error('--node requires a path')
      }
      parsed.nodePath = resolve(value)
      index += 1
    } else if (arg === '--timeout-ms') {
      const raw = argv[index + 1]
      const value = Number.parseInt(raw ?? '', 10)
      if (!Number.isInteger(value) || value <= 0) {
        throw new Error(`--timeout-ms expects a positive integer, got ${String(raw)}`)
      }
      parsed.timeoutMs = value
      index += 1
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return parsed
}

function stageUnpackagedEntry(entryPath) {
  const sourceDir = dirname(entryPath)
  const stageDir = mkdtempSync(join(tmpdir(), 'knotport-harbor-stage-'))
  cpSync(sourceDir, stageDir, { recursive: true })
  for (const marker of PACKAGED_SLOT_MARKERS) {
    rmSync(join(stageDir, marker), { force: true })
  }
  return {
    stageDir,
    entryPath: join(stageDir, 'knotportd-server.js')
  }
}

function waitForServerReady(child, timeoutMs) {
  return new Promise((resolveReady, rejectReady) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) {
        return
      }
      settled = true
      rejectReady(
        new Error(
          `Timed out after ${timeoutMs}ms waiting for knotport_server_ready\nstdout: ${stdout}\nstderr: ${stderr}`
        )
      )
    }, timeoutMs)

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (settled) {
        return
      }
      const ready = parseReadyLine(stdout)
      if (ready) {
        settled = true
        clearTimeout(timer)
        resolveReady(ready)
      }
    })
    child.once('error', (error) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      rejectReady(error)
    })
    child.once('exit', (code, signal) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      rejectReady(
        new Error(
          `knotportd exited before readiness (code=${String(code)}, signal=${String(signal)})\nstdout: ${stdout}\nstderr: ${stderr}`
        )
      )
    })
  })
}

function waitForShutdown(child, timeoutMs) {
  return new Promise((resolveShutdown, rejectShutdown) => {
    if (child.exitCode !== null) {
      resolveShutdown({ code: child.exitCode, signal: child.signalCode })
      return
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      rejectShutdown(new Error(`Timed out after ${timeoutMs}ms waiting for SIGTERM shutdown`))
    }, timeoutMs)
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolveShutdown({ code, signal })
    })
  })
}

export async function runHeadlessBootCheck({
  entryPath,
  nodePath,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  unpackaged = false
}) {
  if (!existsSync(entryPath)) {
    throw new Error(
      `Missing knotportd server bundle at ${entryPath}. Build knotportd first (see benchmarks/kp-bench/adapters/harbor/README.md).`
    )
  }
  if (!existsSync(nodePath)) {
    throw new Error(`Missing Node runtime executable at ${nodePath}.`)
  }

  const shouldStageUnpackaged = unpackaged || !existsSync(join(dirname(entryPath), '.version'))
  let stageDir = null
  let effectiveEntry = entryPath
  const userDataDir = mkdtempSync(join(tmpdir(), 'knotport-harbor-boot-'))

  try {
    if (shouldStageUnpackaged) {
      const staged = stageUnpackagedEntry(entryPath)
      stageDir = staged.stageDir
      effectiveEntry = staged.entryPath
    }

    const env = buildHeadlessLaunchEnv(process.env, userDataDir)
    const smoke = spawnSync(nodePath, [effectiveEntry, '--knotportd-smoke-load-check'], {
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      shell: false
    })
    if (smoke.error) {
      throw smoke.error
    }
    if (smoke.status !== 0) {
      throw new Error(
        `--knotportd-smoke-load-check exited ${String(smoke.status)}: ${smoke.stderr || smoke.stdout}`
      )
    }

    const args = [effectiveEntry, ...buildKnotportdArgs()]
    const child = spawn(nodePath, args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false
    })
    try {
      const readyPayload = await waitForServerReady(child, timeoutMs)
      const ready = validateReadyPayload(readyPayload)
      child.kill('SIGTERM')
      const shutdown = await waitForShutdown(child, DEFAULT_SHUTDOWN_TIMEOUT_MS)
      if (shutdown.code !== 0) {
        throw new Error(
          `Expected clean SIGTERM exit code 0, got code=${String(shutdown.code)} signal=${String(shutdown.signal)}`
        )
      }
      return {
        ok: true,
        mode: shouldStageUnpackaged ? 'unpackaged' : 'packaged',
        displayUnset: !('DISPLAY' in env),
        smokeLoadExitCode: smoke.status,
        ready,
        shutdown
      }
    } finally {
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGKILL')
      }
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
    if (stageDir) {
      rmSync(stageDir, { recursive: true, force: true })
    }
  }
}

const USAGE = `Usage: node benchmarks/kp-bench/adapters/harbor/check-headless-boot.mjs [options]

Verify that headless knotportd boots with DISPLAY unset, emits knotport_server_ready
with a healthy terminal daemon, and exits cleanly on SIGTERM.

Options:
  --entry <path>       Path to knotportd-server.js (default: out/knotportd/knotportd-server.js)
  --node <path>        Path to Node >= 24 binary (default: pinned runtime in out/runtimes/node-*)
  --timeout-ms <ms>    Startup timeout in milliseconds (default: ${DEFAULT_TIMEOUT_MS})
  --unpackaged         Stage an unpackaged temp copy without .runtime-node/.server-target/.version
  --help, -h           Show this help text
`

async function main() {
  const cli = parseCliArgs(process.argv.slice(2))
  if (cli.help) {
    process.stdout.write(USAGE)
    return
  }
  const repoRoot = resolve(import.meta.dirname, '../../../..')
  const defaults = resolveDefaultRuntimePaths(repoRoot)
  const report = await runHeadlessBootCheck({
    entryPath: cli.entryPath ?? defaults.entryPath,
    nodePath: cli.nodePath ?? defaults.nodePath,
    timeoutMs: cli.timeoutMs,
    unpackaged: cli.unpackaged
  })
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(
      `[harbor-headless-boot] FAIL: ${error instanceof Error ? error.message : String(error)}\n`
    )
    process.exitCode = 1
  })
}

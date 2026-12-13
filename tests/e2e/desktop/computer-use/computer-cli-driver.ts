import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { access, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createElectronHomeIsolation } from '../electron-fixtures/electron-home-isolation'

const execFileAsync = promisify(execFile)
const RUNTIME_METADATA_FILE = 'knotport-runtime.json'
let knotportDevUserDataPath: string | null = null
let knotportServeProcess: ChildProcess | null = null
let knotportServeStdout = ''
let knotportServeStderr = ''

export type CliResult = {
  stdout: string
  stderr: string
}

type RunKnotportCliOptions = {
  retryMissingRuntimeMetadata?: boolean
}

export async function runKnotportCli(
  args: string[],
  options: RunKnotportCliOptions = {}
): Promise<CliResult> {
  try {
    return await runKnotportCliOnce(args)
  } catch (error) {
    if (
      options.retryMissingRuntimeMetadata !== false &&
      isMissingRuntimeMetadataError(args, error)
    ) {
      // Windows can lose the dev runtime while launching the fixture app; reopen once before the desktop action.
      await ensureKnotportRuntimeLaunched()
      return await runKnotportCliOnce(args)
    }
    throw error
  }
}

async function runKnotportCliOnce(args: string[]): Promise<CliResult> {
  const devCli = join(process.cwd(), 'config/scripts/development/launch/knotport-dev.mjs')
  const command = process.env.KNOTPORT_COMPUTER_CLI ?? process.execPath
  const cliArgs = process.env.KNOTPORT_COMPUTER_CLI ? args : [devCli, ...args]
  const env = process.env.KNOTPORT_COMPUTER_CLI
    ? { ...process.env }
    : await createComputerE2ERuntimeEnv()
  try {
    const result = await execFileAsync(command, cliArgs, {
      env,
      maxBuffer: 20 * 1024 * 1024
    })
    return { stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    if (error && typeof error === 'object' && 'stdout' in error && 'stderr' in error) {
      const output = error as { message: string; stdout: string; stderr: string }
      throw new Error(`${output.message}\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}`)
    }
    throw error
  }
}

export async function ensureKnotportRuntimeLaunched(): Promise<void> {
  if (!process.env.KNOTPORT_COMPUTER_CLI && process.platform === 'win32') {
    await ensureKnotportRuntimeServed()
    return
  }
  await runKnotportCli(['open', '--json'], { retryMissingRuntimeMetadata: false })
  await waitForKnotportRuntimeReady()
}

export async function stopKnotportRuntime(): Promise<void> {
  const processToStop = knotportServeProcess
  if (!processToStop?.pid) {
    return
  }
  knotportServeProcess = null
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(processToStop.pid), '/T', '/F'])
    } catch {
      // The foreground test runtime may already have exited.
    }
    return
  }
  processToStop.kill()
}

export function parseJsonOutput<T>(stdout: string): T {
  return JSON.parse(stdout) as T
}

async function getComputerE2eKnotportDevUserDataPath(): Promise<string> {
  if (!knotportDevUserDataPath) {
    // Use a fresh profile so a retained dev runtime cannot execute stale provider code.
    knotportDevUserDataPath = await mkdtemp(join(tmpdir(), 'knotport-computer-runtime-'))
  }
  return knotportDevUserDataPath
}

async function waitForKnotportRuntimeReady(): Promise<void> {
  const userDataPath = await getComputerE2eKnotportDevUserDataPath()
  const metadataPath = join(userDataPath, RUNTIME_METADATA_FILE)
  const deadline = Date.now() + 15000
  let lastError: unknown = null

  while (Date.now() < deadline) {
    try {
      await access(metadataPath)
      const status = parseJsonOutput<{
        result: { runtime: { reachable: boolean } }
      }>(
        (await runKnotportCli(['status', '--json'], { retryMissingRuntimeMetadata: false })).stdout
      )
      if (status.result.runtime.reachable) {
        return
      }
    } catch (error) {
      lastError = error
    }
    await delay(250)
  }

  const detail = [
    lastError instanceof Error ? `Last error: ${lastError.message}` : null,
    knotportServeStdout.trim() ? `serve stdout: ${knotportServeStdout.trim()}` : null,
    knotportServeStderr.trim() ? `serve stderr: ${knotportServeStderr.trim()}` : null
  ]
    .filter(Boolean)
    .join(' ')
  throw new Error(`Knotport runtime metadata was not ready at ${metadataPath}.${detail}`)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function ensureKnotportRuntimeServed(): Promise<void> {
  if (!knotportServeProcess || knotportServeProcess.exitCode !== null) {
    const devCli = join(process.cwd(), 'config/scripts/development/launch/knotport-dev.mjs')
    const env = await createComputerE2ERuntimeEnv()
    knotportServeStdout = ''
    knotportServeStderr = ''
    knotportServeProcess = spawn(process.execPath, [devCli, 'serve', '--no-pairing', '--json'], {
      env,
      windowsHide: true
    })
    knotportServeProcess.stdout?.on('data', (chunk) => {
      knotportServeStdout += String(chunk)
    })
    knotportServeProcess.stderr?.on('data', (chunk) => {
      knotportServeStderr += String(chunk)
    })
    knotportServeProcess.once('exit', () => {
      knotportServeProcess = null
    })
    process.once('exit', () => {
      knotportServeProcess?.kill()
    })
  }
  await waitForKnotportRuntimeReady()
}

async function createComputerE2ERuntimeEnv(): Promise<NodeJS.ProcessEnv> {
  const userDataDir =
    process.env.KNOTPORT_DEV_USER_DATA_PATH ?? (await getComputerE2eKnotportDevUserDataPath())
  // Strip ELECTRON_RUN_AS_NODE or the Electron child runs as plain Node.
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...inheritedEnv } = process.env
  void _electronRunAsNode
  const isolation = createElectronHomeIsolation({
    inheritedEnv,
    launchEnv: {},
    extraEnv: {},
    userDataDir
  })
  return {
    ...isolation.env,
    // Keep CLI and Electron on the same runtime metadata while fixture HOME/Codex isolation remains in force.
    KNOTPORT_DEV_USER_DATA_PATH: userDataDir
  }
}

function isMissingRuntimeMetadataError(args: string[], error: unknown): boolean {
  if (args[0] !== 'computer') {
    return false
  }
  if (!error || typeof error !== 'object' || !('message' in error)) {
    return false
  }
  const message = String((error as { message?: unknown }).message)
  return (
    message.includes('"code": "runtime_unavailable"') &&
    message.includes('Could not read Knotport runtime metadata')
  )
}

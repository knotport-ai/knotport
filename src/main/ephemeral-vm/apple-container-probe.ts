// CLI detection and default command runner for macOS Apple Container microVMs (`apple/container`).
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { EnvironmentProviderError } from '../environment-providers/environment-provider-driver'
import { DEFAULT_APPLE_CONTAINER_CLI } from './apple-container-command'

const execFileAsync = promisify(execFile)
const DEFAULT_DETECTION_TIMEOUT_MS = 5_000
const DEFAULT_LIFECYCLE_TIMEOUT_MS = 60_000

export type AppleContainerCommandOutput = {
  stdout: string
  stderr: string
  exitCode: number
}

export type AppleContainerCommandRunner = (
  program: string,
  args: readonly string[],
  options?: { signal?: AbortSignal; timeoutMs?: number }
) => Promise<AppleContainerCommandOutput>

export type AppleContainerAvailability =
  | { available: true; platform: 'darwin'; cliPath: string; version: string }
  | { available: false; platform: NodeJS.Platform; cliPath: string; reason: string }

function toUtf8String(value: string | Buffer | undefined): string {
  if (typeof value === 'string') {
    return value
  }
  return Buffer.isBuffer(value) ? value.toString('utf8') : ''
}

export const defaultAppleContainerRunner: AppleContainerCommandRunner = async (
  program,
  args,
  options
) => {
  try {
    const { stdout, stderr } = await execFileAsync(program, [...args], {
      signal: options?.signal,
      timeout: options?.timeoutMs ?? DEFAULT_LIFECYCLE_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024
    })
    return { stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), exitCode: 0 }
  } catch (error) {
    const execErr = error as {
      code?: string | number
      stdout?: string | Buffer
      stderr?: string | Buffer
      message?: string
      name?: string
    }
    if (execErr.name === 'AbortError') {
      throw new EnvironmentProviderError('aborted', 'Apple Container command was aborted.')
    }
    if (execErr.code === 'ENOENT') {
      throw new EnvironmentProviderError(
        'unavailable',
        `Apple Container CLI ("${program}") is not installed or not on PATH.`,
        'cli_not_found'
      )
    }
    return {
      stdout: toUtf8String(execErr.stdout),
      stderr: toUtf8String(execErr.stderr) || (execErr.message ?? ''),
      exitCode: typeof execErr.code === 'number' ? execErr.code : 1
    }
  }
}

export function parseAppleContainerVersion(output: string): string | null {
  const trimmed = output.trim()
  if (!trimmed) {
    return null
  }
  const semverMatch = trimmed.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)
  return semverMatch ? semverMatch[0] : trimmed.split(/\r?\n/, 1)[0]?.trim() || null
}

/** Detects whether the native macOS Apple Container CLI (`apple/container`) is installed and usable. */
export async function detectAppleContainerCli(options?: {
  platform?: NodeJS.Platform
  cliPath?: string
  runner?: AppleContainerCommandRunner
  signal?: AbortSignal
}): Promise<AppleContainerAvailability> {
  const platform = options?.platform ?? process.platform
  const cliPath = options?.cliPath?.trim() || DEFAULT_APPLE_CONTAINER_CLI
  if (platform !== 'darwin') {
    return {
      available: false,
      platform,
      cliPath,
      reason: `Apple Container microVMs require macOS (darwin); current platform is ${platform}.`
    }
  }
  const runner = options?.runner ?? defaultAppleContainerRunner
  try {
    const result = await runner(cliPath, ['--version'], {
      signal: options?.signal,
      timeoutMs: DEFAULT_DETECTION_TIMEOUT_MS
    })
    if (result.exitCode !== 0) {
      const detail = result.stderr.trim() || result.stdout.trim() || `exit code ${result.exitCode}`
      return {
        available: false,
        platform: 'darwin',
        cliPath,
        reason: `CLI probe failed: ${detail}`
      }
    }
    const version = parseAppleContainerVersion(result.stdout || result.stderr)
    if (!version) {
      return {
        available: false,
        platform: 'darwin',
        cliPath,
        reason: 'Apple Container CLI returned an empty version response.'
      }
    }
    return { available: true, platform: 'darwin', cliPath, version }
  } catch (error) {
    return {
      available: false,
      platform: 'darwin',
      cliPath,
      reason: error instanceof Error ? error.message : 'Apple Container CLI is unavailable.'
    }
  }
}

// Optional macOS Apple Container microVM driver (`apple/container` Virtualization Framework).
// Isolates untrusted repositories inside per-container Linux microVMs mounting only the target
// worktree with zero host secrets, network isolation, and clean ephemeral teardown.
import { homedir } from 'node:os'
import {
  EnvironmentProviderError,
  isEnvironmentProviderError,
  type EnvironmentCreateSpec,
  type EnvironmentHandle,
  type EnvironmentProviderCallContext,
  type EnvironmentProviderCapabilities,
  type EnvironmentProviderDriver,
  type EnvironmentReady,
  type EnvironmentStatus,
  type EnvironmentStatusSnapshot
} from '../environment-providers/environment-provider-driver'
import type {
  EphemeralVmRecipeResult,
  JsonValue
} from '../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipes'
import {
  APPLE_CONTAINER_WORKSPACE_MOUNT,
  buildAppleContainerDeleteArgs,
  buildAppleContainerInspectArgs,
  buildAppleContainerLaunchCommand,
  buildAppleContainerStartArgs,
  buildAppleContainerStopArgs,
  DEFAULT_APPLE_CONTAINER_CLI,
  type AppleContainerLaunchCommand,
  type AppleContainerNetworkMode
} from './apple-container-command'
import {
  defaultAppleContainerRunner,
  detectAppleContainerCli,
  type AppleContainerAvailability,
  type AppleContainerCommandRunner
} from './apple-container-probe'

export * from './apple-container-command'
export * from './apple-container-probe'

export const APPLE_CONTAINER_DRIVER_ID = 'apple-container'

export type AppleContainerDriverOptions = {
  worktreePath: string
  image?: string
  readOnlyWorktree?: boolean
  readOnlyRootFs?: boolean
  networkMode?: AppleContainerNetworkMode
  egressProxyUrl?: string
  cpus?: number
  memoryMb?: number
  command?: readonly string[]
  env?: Readonly<Record<string, string>>
  cliPath?: string
  platform?: NodeJS.Platform
  homeDir?: string
  runner?: AppleContainerCommandRunner
}

function isNotFoundStderr(stderr: string): boolean {
  const lower = stderr.toLowerCase()
  return (
    lower.includes('not found') ||
    lower.includes('no such container') ||
    lower.includes('does not exist')
  )
}

function parseInspectStatus(stdout: string): EnvironmentStatus {
  try {
    const parsed = JSON.parse(stdout) as unknown
    const entry = Array.isArray(parsed) ? parsed[0] : parsed
    if (entry && typeof entry === 'object') {
      const rec = entry as { status?: unknown; state?: { status?: unknown; running?: unknown } }
      const raw =
        typeof rec.status === 'string'
          ? rec.status
          : typeof rec.state?.status === 'string'
            ? rec.state.status
            : rec.state?.running === true
              ? 'running'
              : ''
      const lower = raw.toLowerCase()
      if (lower === 'running') {
        return 'running'
      }
      if (lower === 'stopped' || lower === 'exited' || lower === 'created') {
        return 'suspended'
      }
    }
  } catch {
    // Non-JSON output falls back to text inspection.
  }
  return stdout.toLowerCase().includes('running') ? 'running' : 'suspended'
}

export class AppleContainerDriver implements EnvironmentProviderDriver {
  readonly id = APPLE_CONTAINER_DRIVER_ID
  readonly capabilities: EnvironmentProviderCapabilities = {
    memoryPause: false,
    maxSessionMs: null,
    fsPersistOnStop: true,
    idleStopMs: null
  }

  private readonly cliPath: string
  private readonly platform: NodeJS.Platform
  private readonly homeDir: string
  private readonly runner: AppleContainerCommandRunner
  private readonly statuses = new Map<string, EnvironmentStatus>()

  constructor(private readonly options: AppleContainerDriverOptions) {
    this.cliPath = options.cliPath?.trim() || DEFAULT_APPLE_CONTAINER_CLI
    this.platform = options.platform ?? process.platform
    this.homeDir = options.homeDir ?? homedir()
    this.runner = options.runner ?? defaultAppleContainerRunner
  }

  detectAvailability(signal?: AbortSignal): Promise<AppleContainerAvailability> {
    return detectAppleContainerCli({
      platform: this.platform,
      cliPath: this.cliPath,
      runner: this.runner,
      signal
    })
  }

  buildLaunchCommand(workspaceId: string): AppleContainerLaunchCommand {
    return buildAppleContainerLaunchCommand(
      { ...this.options, workspaceId, homeDir: this.homeDir },
      this.cliPath
    )
  }

  create(
    spec: EnvironmentCreateSpec,
    ctx: EnvironmentProviderCallContext = {}
  ): Promise<EnvironmentReady> {
    return catalogued(async () => {
      const availability = await this.detectAvailability(ctx.signal)
      if (!availability.available) {
        throw new EnvironmentProviderError('unavailable', availability.reason, 'cli_unavailable')
      }
      const launch = this.buildLaunchCommand(spec.workspaceId)
      ctx.onProgress?.({ phase: 'provisioning', message: `Starting ${launch.containerName}` })
      const runResult = await this.runner(launch.program, launch.args, { signal: ctx.signal })
      if (runResult.exitCode !== 0) {
        throw new EnvironmentProviderError(
          'unavailable',
          runResult.stderr.trim() ||
            runResult.stdout.trim() ||
            `Failed to start microVM "${launch.containerName}".`
        )
      }
      const result: EphemeralVmRecipeResult = {
        schemaVersion: 1,
        connection: {
          type: 'ssh',
          target: {
            label: launch.containerName,
            host: launch.containerName,
            port: 22,
            username: 'root',
            proxyCommand: `${launch.program} exec --interactive ${launch.containerName} nc 127.0.0.1 22`
          },
          projectRoot: APPLE_CONTAINER_WORKSPACE_MOUNT
        },
        userData: {
          driverId: APPLE_CONTAINER_DRIVER_ID,
          containerName: launch.containerName,
          networkMode: launch.networkMode,
          readOnlyWorktree: launch.readOnlyWorktree,
          readOnlyRootFs: launch.readOnlyRootFs
        }
      }
      const handle: EnvironmentHandle = {
        driverId: APPLE_CONTAINER_DRIVER_ID,
        environmentId: launch.containerName,
        driverState: {
          containerName: launch.containerName,
          worktreePath: launch.resolvedWorktreePath,
          networkMode: launch.networkMode,
          readOnlyWorktree: launch.readOnlyWorktree,
          readOnlyRootFs: launch.readOnlyRootFs,
          recipeResult: JSON.parse(JSON.stringify(result)) as JsonValue
        }
      }
      this.statuses.set(launch.containerName, 'running')
      return { handle, result, session: { startedAt: Date.now(), deadlineAt: null } }
    })
  }

  suspend(
    handle: EnvironmentHandle,
    ctx: EnvironmentProviderCallContext = {}
  ): Promise<EnvironmentStatusSnapshot> {
    return catalogued(async () => {
      const name = this.readContainerName(handle)
      ctx.onProgress?.({ phase: 'suspending' })
      const res = await this.runner(this.cliPath, buildAppleContainerStopArgs(name), {
        signal: ctx.signal
      })
      if (res.exitCode !== 0 && !isNotFoundStderr(res.stderr)) {
        throw new EnvironmentProviderError(
          'unavailable',
          res.stderr.trim() || `Stop failed for "${name}".`
        )
      }
      this.statuses.set(name, 'suspended')
      return { status: 'suspended', session: null }
    })
  }

  resume(
    handle: EnvironmentHandle,
    ctx: EnvironmentProviderCallContext = {}
  ): Promise<EnvironmentReady> {
    return catalogued(async () => {
      const name = this.readContainerName(handle)
      const recipeResult = handle.driverState.recipeResult as EphemeralVmRecipeResult | undefined
      if (!recipeResult || typeof recipeResult !== 'object') {
        throw new EnvironmentProviderError(
          'invalid_request',
          'Handle is missing connection metadata.'
        )
      }
      ctx.onProgress?.({ phase: 'resuming' })
      const res = await this.runner(this.cliPath, buildAppleContainerStartArgs(name), {
        signal: ctx.signal
      })
      if (res.exitCode !== 0) {
        throw new EnvironmentProviderError(
          'unavailable',
          res.stderr.trim() || `Resume failed for "${name}".`
        )
      }
      this.statuses.set(name, 'running')
      return { handle, result: recipeResult, session: { startedAt: Date.now(), deadlineAt: null } }
    })
  }

  destroy(handle: EnvironmentHandle, ctx: EnvironmentProviderCallContext = {}): Promise<void> {
    return catalogued(async () => {
      const name = this.readContainerName(handle)
      if (this.statuses.get(name) === 'destroyed') {
        return
      }
      ctx.onProgress?.({ phase: 'destroying' })
      await this.runner(this.cliPath, buildAppleContainerStopArgs(name), {
        signal: ctx.signal
      }).catch(() => undefined)
      const del = await this.runner(this.cliPath, buildAppleContainerDeleteArgs(name), {
        signal: ctx.signal
      })
      if (del.exitCode !== 0 && !isNotFoundStderr(del.stderr)) {
        throw new EnvironmentProviderError(
          'unavailable',
          del.stderr.trim() || `Delete failed for "${name}".`
        )
      }
      this.statuses.set(name, 'destroyed')
    })
  }

  status(
    handle: EnvironmentHandle,
    ctx: EnvironmentProviderCallContext = {}
  ): Promise<EnvironmentStatusSnapshot> {
    return catalogued(async () => {
      const name = this.readContainerName(handle)
      const res = await this.runner(this.cliPath, buildAppleContainerInspectArgs(name), {
        signal: ctx.signal
      })
      if (res.exitCode !== 0) {
        if (isNotFoundStderr(res.stderr)) {
          this.statuses.set(name, 'destroyed')
          return { status: 'destroyed', session: null }
        }
        throw new EnvironmentProviderError(
          'unavailable',
          res.stderr.trim() || `Inspect failed for "${name}".`
        )
      }
      const nextStatus = parseInspectStatus(res.stdout)
      this.statuses.set(name, nextStatus)
      return { status: nextStatus, session: null }
    })
  }

  private readContainerName(handle: EnvironmentHandle): string {
    if (handle.driverId !== APPLE_CONTAINER_DRIVER_ID) {
      throw new EnvironmentProviderError('invalid_request', 'Handle belongs to another driver.')
    }
    const name =
      typeof handle.driverState.containerName === 'string' &&
      handle.driverState.containerName.trim()
        ? handle.driverState.containerName.trim()
        : handle.environmentId.trim()
    if (!name) {
      throw new EnvironmentProviderError('invalid_request', 'Handle is missing containerName.')
    }
    return name
  }
}

async function catalogued<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isEnvironmentProviderError(error)) {
      throw error
    }
    throw new EnvironmentProviderError(
      'unavailable',
      error instanceof Error ? error.message : String(error)
    )
  }
}

import { runProcess } from '@knotport/process-host'
import { constants } from 'node:fs'
import { access, lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { AGENT_SESSION_FAILURE_COPY } from '../../shared/agent-session/failures/agent-session-failure-copy'
import { desktopResourcesPath, isPackagedDesktop } from '../host/desktop-resource-directory'
import {
  AgentSessionAcquisitionRefusal,
  launchPreparationFailure
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import { linuxSandboxProblem, linuxSandboxProblemText } from './linux-sandbox-problem'
import { ensureRuntimeShimsDirAsync, resolveRuntimeShimsDir } from './runtime-shims'
import { resolveKnotportGuardBinaryAsync, serializeSandboxConfig } from './knotport-guard-binary'

const CHECK_TIMEOUT_MS = 5_000
const guardCheckArgs = [
  'exec',
  '--policy-json',
  serializeSandboxConfig({ profile: 'workspace-yolo', homeDir: '/nonexistent' }),
  '--',
  '/usr/bin/true'
]
type GuardCheck = { path: string; signature: string; result: Promise<boolean> }
let lastCheck: GuardCheck | undefined
let developmentGuardPath: string | null = null
let preparationFailed = false
let checkedGuardPath: string | null = null
let guardProblem = 'was not checked before this launch'
let linuxProblem: string | null = null
let workingLinuxGuard: string | null = null

export function requiresPackagedWorkspaceSandbox(platform = process.platform): boolean {
  return platform === 'darwin' && isPackagedDesktop()
}

function bundledGuardPath(): string | null {
  const resources = desktopResourcesPath()
  return resources ? join(resources, 'bin', 'knotport-guard') : null
}

function runGuardCheck(program: string) {
  return runProcess({
    program,
    args: guardCheckArgs,
    cwd: '/',
    env: {},
    timeoutMs: CHECK_TIMEOUT_MS
  })
}

async function checkGuard(program: string): Promise<boolean> {
  const check = async (): Promise<boolean> => {
    try {
      const result = await runGuardCheck(program)
      return result.code === 0 && !result.timedOut
    } catch {
      return false
    }
  }
  return (await check()) || check()
}

/** A failure is checked again on the next launch, so installing Bubblewrap needs no restart. */
async function findLinuxProblem(guard: string): Promise<string | null> {
  if (workingLinuxGuard === guard) {
    return null
  }
  try {
    const result = await runGuardCheck(guard)
    if (result.timedOut) {
      return null
    }
    if (result.code !== 0) {
      return linuxSandboxProblemText(linuxSandboxProblem(result.stderr))
    }
    workingLinuxGuard = guard
    return null
  } catch {
    // The launch itself reports a guard that cannot run.
    return null
  }
}

// Synchronous provider callbacks must never perform directory setup. Share the
// first installation across concurrent launches, and retry a failed installation.
let preparedShims: { dir: string; ready: Promise<void> } | undefined
function prepareShims(shimDir?: string) {
  const dir = resolveRuntimeShimsDir({ shimDir })
  if (preparedShims?.dir === dir) {
    return preparedShims.ready
  }
  const ready = ensureRuntimeShimsDirAsync({ shimDir: dir })
    .then(() => undefined)
    .catch((error: unknown) => {
      if (preparedShims?.ready === ready) {
        preparedShims = undefined
      }
      throw error
    })
  preparedShims = { dir, ready }
  return ready
}

export async function prepareWorkspaceSandbox(
  platform = process.platform,
  shimDir?: string
): Promise<void> {
  if (platform !== 'darwin' && platform !== 'linux') {
    return
  }
  if (!requiresPackagedWorkspaceSandbox(platform)) {
    const guard = await resolveKnotportGuardBinaryAsync()
    try {
      if (guard) {
        await prepareShims(shimDir)
      }
      linuxProblem = guard && platform === 'linux' ? await findLinuxProblem(guard) : null
      preparationFailed = false
      developmentGuardPath = guard
    } catch {
      preparationFailed = true
      developmentGuardPath = null
    }
    return
  }
  const path = bundledGuardPath()
  try {
    if (path) {
      const stat = await lstat(path)
      if (stat.isFile() && (await lstat(dirname(path))).isDirectory()) {
        await access(path, constants.X_OK)
        const signature = `${stat.ino}:${stat.mtimeMs}`
        if (lastCheck?.path !== path || lastCheck.signature !== signature) {
          checkedGuardPath = null
          lastCheck = { path, signature, result: checkGuard(path) }
        }
        const check = lastCheck
        const ok = await check.result
        if (ok) {
          await prepareShims(shimDir)
        }
        if (lastCheck === check) {
          checkedGuardPath = ok ? path : null
          if (!ok) {
            guardProblem = 'failed its sandbox check'
            // A check can time out on a busy computer: the next launch checks again.
            lastCheck = undefined
          }
        }
        return
      }
    }
  } catch {
    // A missing or unreadable guard is reported when the next launch is refused.
  }
  lastCheck = undefined
  checkedGuardPath = null
  guardProblem = 'is missing or not executable'
}

export function resolveWorkspaceSandboxGuard(
  platform: NodeJS.Platform,
  binaryPath: string | null | undefined
): string | null {
  if (requiresPackagedWorkspaceSandbox(platform)) {
    if (checkedGuardPath && checkedGuardPath === bundledGuardPath()) {
      return checkedGuardPath
    }
    console.warn(
      `[workspace-sandbox] Agent launch refused because bin/knotport-guard ${guardProblem}`
    )
    throw new AgentSessionAcquisitionRefusal(
      AGENT_SESSION_FAILURE_COPY.workspaceSandboxUnavailable,
      'workspaceSandboxUnavailable'
    )
  }

  if (preparationFailed) {
    throw launchPreparationFailure(new Error('Could not prepare the workspace sandbox shims.'))
  }
  if (platform === 'linux' && binaryPath === undefined && linuxProblem) {
    throw launchPreparationFailure(new Error(linuxProblem))
  }
  const guard = binaryPath === undefined ? developmentGuardPath : binaryPath
  if (guard || !desktopResourcesPath() || isPackagedDesktop()) {
    return guard
  }
  if (process.env.KNOTPORT_DEV_ALLOW_UNSANDBOXED_AGENTS === '1') {
    return null
  }
  throw launchPreparationFailure(
    new Error(
      'Knotport could not start this agent because knotport-guard has not been built. Run cargo build --locked --manifest-path crates/knotport-guard/Cargo.toml and try again.'
    )
  )
}

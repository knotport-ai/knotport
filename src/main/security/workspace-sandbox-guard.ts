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
import { resolveKnotportGuardBinary, serializeSandboxConfig } from './knotport-guard-binary'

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
let checkedGuardPath: string | null = null

export function requiresPackagedWorkspaceSandbox(platform = process.platform): boolean {
  return platform === 'darwin' && isPackagedDesktop()
}

function bundledGuardPath(): string | null {
  const resources = desktopResourcesPath()
  return resources ? join(resources, 'bin', 'knotport-guard') : null
}

async function checkGuard(program: string): Promise<boolean> {
  const check = async (): Promise<boolean> => {
    try {
      const result = await runProcess({
        program,
        args: guardCheckArgs,
        cwd: '/',
        env: {},
        timeoutMs: CHECK_TIMEOUT_MS
      })
      return result.code === 0 && !result.timedOut
    } catch {
      return false
    }
  }
  return (await check()) || check()
}

export async function prepareWorkspaceSandbox(platform = process.platform): Promise<void> {
  if (!requiresPackagedWorkspaceSandbox(platform)) {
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
        if (lastCheck === check) {
          checkedGuardPath = ok ? path : null
        }
        return
      }
    }
  } catch {
    // A missing or unreadable guard is reported when the next launch is refused.
  }
  lastCheck = undefined
  checkedGuardPath = null
}

export function resolveWorkspaceSandboxGuard(
  platform: NodeJS.Platform,
  binaryPath: string | null | undefined,
  env: NodeJS.ProcessEnv
): string | null {
  if (requiresPackagedWorkspaceSandbox(platform)) {
    if (checkedGuardPath && checkedGuardPath === bundledGuardPath()) {
      return checkedGuardPath
    }
    console.warn(
      '[workspace-sandbox] Agent launch refused because bin/knotport-guard is unavailable'
    )
    throw new AgentSessionAcquisitionRefusal(
      AGENT_SESSION_FAILURE_COPY.workspaceSandboxUnavailable,
      'workspaceSandboxUnavailable'
    )
  }

  const guard = resolveKnotportGuardBinary({ binaryPath, env })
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

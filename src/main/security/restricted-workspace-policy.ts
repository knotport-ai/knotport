import { requiresPackagedWorkspaceSandbox } from './workspace-sandbox-guard'
import {
  KNOTPORT_WORKSPACE_SANDBOX_ENV,
  parseSandboxEnvFlag
} from './universal-agent-sandbox-policy'

let globalWorkspaceSandboxEnabled = true

export function getGlobalWorkspaceSandboxEnabled(): boolean {
  return globalWorkspaceSandboxEnabled
}

export function setGlobalWorkspaceSandboxEnabled(enabled: boolean): void {
  globalWorkspaceSandboxEnabled = enabled
}

export function isWorkspaceSandboxEnabled(
  explicit?: boolean,
  env?: Readonly<Record<string, string | undefined>>
): boolean {
  if (requiresPackagedWorkspaceSandbox()) {
    return true
  }
  if (explicit !== undefined) {
    return explicit
  }
  return (
    parseSandboxEnvFlag(env?.[KNOTPORT_WORKSPACE_SANDBOX_ENV]) ??
    parseSandboxEnvFlag(process.env[KNOTPORT_WORKSPACE_SANDBOX_ENV]) ??
    globalWorkspaceSandboxEnabled
  )
}

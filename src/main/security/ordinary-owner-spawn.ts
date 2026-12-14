import {
  GITHUB_BROKER_GIT_PROXY_ENV,
  GITHUB_BROKER_REPOSITORY_ENV,
  GITHUB_BROKER_STATUS_ENV,
  GITHUB_BROKER_TOKEN_ENV
} from '../../shared/security/github-broker-contract'
import { delimiter, join, resolve } from 'node:path'
import {
  KNOTPORT_GUARD_APPROVED_CMD_HASH_ENV,
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_FILE_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  resolveRuntimeShimsDir,
  KNOTPORT_RUNTIME_SHIM_DIR_ENV
} from './runtime-shims'
import { requiresPackagedWorkspaceSandbox } from './workspace-sandbox-guard'
import {
  KNOTPORT_WORKSPACE_SANDBOX_ENV,
  parseSandboxEnvFlag,
  passthroughAgentSpawn,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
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

export const ORDINARY_OWNER_ENV_TO_DELETE = [
  KNOTPORT_RUNTIME_SHIM_DIR_ENV,
  KNOTPORT_GUARD_APPROVED_CMD_HASH_ENV,
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_FILE_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  GITHUB_BROKER_GIT_PROXY_ENV,
  GITHUB_BROKER_REPOSITORY_ENV,
  GITHUB_BROKER_STATUS_ENV,
  GITHUB_BROKER_TOKEN_ENV,
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN'
]

export function spawnOrdinaryOwner(
  input: WrapAgentSpawnInput,
  env: Record<string, string>
): WrappedAgentSpawn {
  const managedDir = resolveRuntimeShimsDir({ shimDir: input.shimDir, homeDir: input.homeDir })
  const inheritedShim = env[KNOTPORT_RUNTIME_SHIM_DIR_ENV]
  for (const key of ORDINARY_OWNER_ENV_TO_DELETE) {
    delete env[key]
  }
  const searchPath = env.PATH ?? process.env.PATH
  if (searchPath !== undefined) {
    const appShims = [managedDir, join(managedDir, 'owner-cli'), inheritedShim]
    env.PATH = searchPath
      .split(delimiter)
      .filter((entry) => !entry || !appShims.includes(resolve(entry)))
      .join(delimiter)
  }
  // The host already placed the app's actual CLI launcher on PATH. No forwarding shims
  // participate in native owner execution, including for arbitrary user-installed tools.
  return {
    ...passthroughAgentSpawn(input, env, 'workspace-yolo', [], []),
    nativeOwnerExecution: true,
    readableRoots: []
  }
}

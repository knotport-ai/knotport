import {
  GITHUB_BROKER_GIT_PROXY_ENV,
  GITHUB_BROKER_REPOSITORY_ENV,
  GITHUB_BROKER_STATUS_ENV,
  GITHUB_BROKER_TOKEN_ENV
} from '../../shared/security/github-broker-contract'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import { delimiter, join, resolve } from 'node:path'
import {
  KNOTPORT_GUARD_APPROVED_CMD_HASH_ENV,
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_FILE_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  resolveRuntimeShimsDir,
  KNOTPORT_RUNTIME_SHIM_DIR_ENV
} from './runtime-shims'
import {
  passthroughAgentSpawn,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
} from './universal-agent-sandbox-policy'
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

/** What a native turn for someone else must not inherit from the app's own process. */
export const NATIVE_NON_OWNER_ENV_TO_DELETE: readonly string[] = [
  ...ORDINARY_OWNER_ENV_TO_DELETE,
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
]

/** Removes the app's guard, shims and broker grants, leaving the CLI's own login and PATH. */
function nativeAgentEnv(
  input: WrapAgentSpawnInput,
  env: Record<string, string>
): Record<string, string> {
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
  return env
}

export function spawnOrdinaryOwner(
  input: WrapAgentSpawnInput,
  env: Record<string, string>
): WrappedAgentSpawn {
  // The host already placed the app's actual CLI launcher on PATH. No forwarding shims
  // participate in native owner execution, including for arbitrary user-installed tools.
  return {
    ...passthroughAgentSpawn(input, nativeAgentEnv(input, env), 'workspace-yolo', [], []),
    nativeOwnerExecution: true,
    readableRoots: []
  }
}

/** A turn for someone other than the owner, without OS isolation. It is not owner execution, and it
 *  never carries an owner capability token. */
export function spawnNativeNonOwner(
  input: WrapAgentSpawnInput,
  env: Record<string, string>
): WrappedAgentSpawn {
  const native = nativeAgentEnv(input, env)
  delete native[AGENT_CAPABILITY_TOKEN_ENV]
  delete native[AGENT_RPC_ENDPOINT_ENV]
  return {
    ...passthroughAgentSpawn(input, native, input.profile ?? 'confined-chat', [], []),
    readableRoots: [],
    envToDelete: NATIVE_NON_OWNER_ENV_TO_DELETE
  }
}

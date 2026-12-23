import {
  isNativeRestrictedExecution,
  isVerifiedLocalOwnerExecution
} from './ordinary-owner-authority'
import { recordLaunchReadScope, recordNativeRestrictedReadScope } from './session-read-scope'
import { restrictedAgentSpawn } from './restricted-agent-spawn'
import { spawnNativeRestricted, spawnOrdinaryOwner } from './ordinary-owner-spawn'
import {
  definedEnvRecord,
  KNOTPORT_WORKSPACE_SANDBOX_ENV,
  type AgentSandboxLaunchOptions,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
} from './universal-agent-sandbox-policy'
export { ORDINARY_OWNER_ENV_TO_DELETE } from './ordinary-owner-spawn'
export {
  getGlobalWorkspaceSandboxEnabled,
  setGlobalWorkspaceSandboxEnabled,
  isWorkspaceSandboxEnabled
} from './restricted-workspace-policy'
export {
  KNOTPORT_WORKSPACE_SANDBOX_ENV,
  type AgentSandboxLaunchOptions,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
}

/** Verified local owner launches execute natively without Seatbelt, runtime-shims, or broker
 *  interception. In regular builds every other launch also runs natively, without becoming owner
 *  execution; OS isolation for it is a Nightly or explicit opt-in, which alone needs the guard. */
export function wrapAgentSpawnWithWorkspaceSandbox(input: WrapAgentSpawnInput): WrappedAgentSpawn {
  const platform = input.platform ?? process.platform
  if (isVerifiedLocalOwnerExecution(input)) {
    const baseEnv = definedEnvRecord(input.env)
    return recordLaunchReadScope(input, spawnOrdinaryOwner(input, baseEnv))
  }
  if (isNativeRestrictedExecution(input)) {
    recordNativeRestrictedReadScope(input)
    return spawnNativeRestricted(input, definedEnvRecord(input.env))
  }
  return recordLaunchReadScope(input, restrictedAgentSpawn(input, platform))
}

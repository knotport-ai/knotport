import {
  isNativeNonOwnerExecution,
  isVerifiedLocalOwnerExecution
} from './ordinary-owner-authority'
import { recordConversationReadScope, recordLaunchReadScope } from './session-read-scope'
import { restrictedAgentSpawn } from './restricted-agent-spawn'
import { spawnNativeNonOwner, spawnOrdinaryOwner } from './ordinary-owner-spawn'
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
 *  interception. In regular builds a turn for someone else also runs natively, without becoming owner
 *  execution; OS isolation for it is a Nightly or explicit opt-in. */
export function wrapAgentSpawnWithWorkspaceSandbox(input: WrapAgentSpawnInput): WrappedAgentSpawn {
  const platform = input.platform ?? process.platform
  if (isVerifiedLocalOwnerExecution(input)) {
    const baseEnv = definedEnvRecord(input.env)
    return recordLaunchReadScope(input, spawnOrdinaryOwner(input, baseEnv))
  }
  if (isNativeNonOwnerExecution(input)) {
    recordConversationReadScope(input)
    return spawnNativeNonOwner(input, definedEnvRecord(input.env))
  }
  return recordLaunchReadScope(input, restrictedAgentSpawn(input, platform))
}

import * as Owner from './ordinary-owner-execution'
import * as Capability from '../../shared/security/agent-capability-env'
import { activateNativeProjectGithub } from './github-project-provider'
import { recordLaunchReadScope } from './session-read-scope'
import { restrictedAgentSpawn } from './restricted-agent-spawn'
import { spawnOrdinaryOwner } from './ordinary-owner-spawn'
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

/** Native owner launches do not initialize the restricted workspace runtime. */
export function wrapAgentSpawnWithWorkspaceSandbox(input: WrapAgentSpawnInput): WrappedAgentSpawn {
  const platform = input.platform ?? process.platform
  const ordinaryWorker = Owner.mayUseOrdinaryWorkerLaunch(input, platform, input.cwd)
  if (input.nativeWorkerTerminal && !ordinaryWorker) {
    throw new Error('The worker’s native execution authority changed before launch')
  }
  const inspection = input.ordinaryOwnerInspection
  const ordinaryInspection =
    inspection && Owner.mayUseOrdinaryOwnerInspection(input, platform, input.cwd)
  const ordinaryChat = Owner.mayUseOrdinaryOwnerLaunch(input, platform)
  if (inspection && !ordinaryInspection) {
    throw new Error('The foreground inspection authority is no longer current')
  }
  if (ordinaryWorker || ordinaryInspection || ordinaryChat) {
    const baseEnv = definedEnvRecord(input.env)
    if (ordinaryInspection) {
      delete baseEnv[Capability.AGENT_CAPABILITY_TOKEN_ENV]
      delete baseEnv[Capability.AGENT_RPC_ENDPOINT_ENV]
    }
    const spawn = spawnOrdinaryOwner(input, baseEnv)
    if (ordinaryChat && input.ordinaryOwnerLaunch) {
      const { sessionId, spawnToken } = input.ordinaryOwnerLaunch
      activateNativeProjectGithub(sessionId, spawnToken)
    }
    if (ordinaryInspection) {
      Owner.consumeOrdinaryOwnerInspection(inspection)
    }
    if (ordinaryWorker) {
      Owner.consumeOrdinaryWorkerLaunch(input.sessionId)
    }
    return recordLaunchReadScope(input, spawn)
  }
  return recordLaunchReadScope(input, restrictedAgentSpawn(input, platform))
}

import { parseKnotportSessionAddress } from '../../../shared/agent-session/identity/knotport-session-address'
import type { OrchestrationCallerShowResult } from '../../../shared/orchestration/orchestration-caller-status'
import { ORCHESTRATION_COMPATIBILITY_HOST_KIND_ENV } from '../../../shared/orchestration/orchestration-compatibility-evidence'
import type { RecoverableCallerMethod } from '../../../shared/orchestration/orchestration-owner-recovery'
import {
  readInjectedAgentCapabilityToken,
  readInjectedAgentRpcEndpoint
} from '../../../shared/security/agent-capability-env'
import type { RuntimeClient } from '../../runtime/client'
import { RuntimeClientError } from '../../runtime/connection/types'

function refuseRecovery(): never {
  const step = "Run this command from the bot's active owner chat with its own Knotport CLI."
  throw new RuntimeClientError(
    'no_active_sender_terminal',
    `Knotport could not verify the owner chat for this command. ${step}`,
    { effectsApplied: false, nextSteps: [step] }
  )
}

/** Only a local owner bot can delegate identity to the host. Never copy its address into a request. */
export async function verifyOwnerCaller(
  client: Pick<RuntimeClient, 'call' | 'isRemote'>,
  method: RecoverableCallerMethod,
  flags: ReadonlyMap<string, string | boolean>
): Promise<void> {
  const type = flags.get('type')
  if (
    client.isRemote ||
    flags.has('on') ||
    flags.has('on-client') ||
    (method === 'orchestration.send' && (type === 'worker_done' || type === 'heartbeat')) ||
    process.env[ORCHESTRATION_COMPATIBILITY_HOST_KIND_ENV] ||
    !readInjectedAgentCapabilityToken() ||
    !readInjectedAgentRpcEndpoint()
  ) {
    refuseRecovery()
  }
  const response = await client
    .call<OrchestrationCallerShowResult>('orchestration.callerShow', undefined, {
      timeoutMs: 5_000
    })
    .catch(() => undefined)
  const caller = response?.result?.caller
  const methods = response?.result?.ownerRecoveryMethods
  // Older hosts only recovered workerStart. A successful probe cannot enable any other method there.
  if (
    caller?.live !== true ||
    typeof caller.knotportSessionId !== 'string' ||
    !parseKnotportSessionAddress(caller.knotportSessionId) ||
    (methods === undefined
      ? method !== 'orchestration.workerStart'
      : !Array.isArray(methods) || !methods.includes(method))
  ) {
    refuseRecovery()
  }
}

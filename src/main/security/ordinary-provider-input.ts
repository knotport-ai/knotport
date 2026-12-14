import {
  beginOrdinaryOwnerInput,
  bindOrdinaryOwnerDelegation,
  ordinaryOwnerInputCurrent,
  mayUseOrdinaryOwnerLaunch,
  type OrdinaryOwnerLaunch
} from './ordinary-owner-execution'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'

type Input = { messageId: string; original: object; wire: object }
const authorized = new WeakMap<OrdinaryOwnerLaunch, Input>()
const submitted = new WeakMap<OrdinaryOwnerLaunch, Input>()

/** The provider-specific route invokes this only at its real private-process spawn boundary. */
export function claimOrdinaryProviderProcess(
  sandbox: AgentSandboxLaunchOptions | undefined,
  launch: { nativeOwnerExecution?: true; env?: Record<string, string> },
  platform: NodeJS.Platform = process.platform
): OrdinaryOwnerLaunch | undefined {
  const grant = sandbox?.ordinaryOwnerLaunch
  if (!grant || !launch.nativeOwnerExecution) {
    return undefined
  }
  if (!sandbox || !mayUseOrdinaryOwnerLaunch(sandbox, platform)) {
    throw new Error('The owner provider launch authority is no longer current')
  }
  grant.claimed = true
  bindOrdinaryOwnerDelegation(grant, launch.env)
  return grant
}

/** Authorization is by the committed message and by reference to its actual writer payload. */
export function authorizeOrdinaryProviderInput(
  grant: OrdinaryOwnerLaunch,
  submissionId: string,
  payload: object
): void {
  if (
    !grant.claimed ||
    grant.started ||
    !ordinaryOwnerInputCurrent(grant, submissionId) ||
    authorized.get(grant)?.messageId === submissionId
  ) {
    throw new Error('The provider input no longer matches the current local owner submission')
  }
  authorized.set(grant, { messageId: submissionId, original: payload, wire: payload })
}

export function takeOrdinaryProviderInput(grant: OrdinaryOwnerLaunch, payload: object): void {
  const input = authorized.get(grant)
  if (
    input?.wire !== payload ||
    grant.started ||
    !ordinaryOwnerInputCurrent(grant, input.messageId)
  ) {
    throw new Error('The provider did not receive its authorized owner input')
  }
  authorized.delete(grant)
  submitted.set(grant, input)
  beginOrdinaryOwnerInput(grant)
}

/** The Pi transport adds its streaming mode to the payload just before writing. */
export function reflectOrdinaryProviderWire(
  grant: OrdinaryOwnerLaunch,
  original: object,
  wire: object
): void {
  const input = authorized.get(grant)
  if (
    input?.original !== original ||
    grant.started ||
    !ordinaryOwnerInputCurrent(grant, input.messageId)
  ) {
    throw new Error('The provider did not receive its authorized owner input')
  }
  authorized.set(grant, { ...input, wire })
}

/** Only the Pi adapter's explicit, never-accepted sign-in refusal may re-arm its exact input. */
export function rearmUnwrittenOrdinaryProviderInput(
  grant: OrdinaryOwnerLaunch,
  original: object
): boolean {
  const input = submitted.get(grant)
  if (
    !grant.started ||
    input?.original !== original ||
    !ordinaryOwnerInputCurrent(grant, input.messageId)
  ) {
    return false
  }
  submitted.delete(grant)
  grant.started = false
  delete grant.delegatedBy
  authorized.set(grant, { ...input, wire: original })
  return true
}

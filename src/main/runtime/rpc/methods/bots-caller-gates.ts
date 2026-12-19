// Which bot changes an agent's CLI may not make; the owner's Knotport and phone make them all.
import { InvalidArgumentError, type RpcContext } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { teamSharingOn } from '../../../bots/team-share/team-sharing-switch'

const SHARING_OFF = 'Sharing with teammates is not on for this Knotport account.'

/** Buttons in the owner's Knotport; an agent's CLI never presses them. */
export function ownerOnly(context: RpcContext, refusal: string): void {
  if (isAgentRpcCaller(context.caller)) {
    throw new InvalidArgumentError(refusal)
  }
}

/** The owner's window, and the owner's paired phone (directly or through the paired desktop); never an
 *  agent's CLI, a teammate's share or any other scope. */
export function ownerOrOwnPhoneOnly(context: RpcContext, refusal: string): void {
  ownerOnly(context, refusal)
  const scope = context.callerScope
  if (scope && scope.kind !== 'owner' && scope.kind !== 'mobile') {
    throw new InvalidArgumentError(refusal)
  }
}

/** Refuses team-sharing RPCs while the account's team-sharing switch is off. */
export function requireTeamSharing(): void {
  if (!teamSharingOn()) {
    throw new InvalidArgumentError(SHARING_OFF)
  }
}

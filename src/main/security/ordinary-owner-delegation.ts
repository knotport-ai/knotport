import {
  sessionCapabilityTokens,
  type SessionCapabilityTokenPayload
} from './session-capability-token'
import { currentOrdinaryOwnerDelegation } from './ordinary-owner-execution'
import {
  type OrdinaryOwnerLaunch,
  launches,
  ordinaryOwnerBuild,
  currentOrdinaryOwnerAuthority
} from './ordinary-owner-authority'

/** Pin the authenticated owner input that is delegating right now.
 *
 * Starting something needs the live turn: the child's own token, on the input it was handed.
 * What that turn started then follows the pinned owner proof. It must not follow the child's
 * mutable input pointer, its turn marker, or its process, all of which change as soon as the
 * turn ends, the chat takes its next input, or the provider child is released. Revocation,
 * expiry, taint and the original owner checks stay live through the pinned proofs. */
export function captureOrdinaryOwnerDelegation(principal: SessionCapabilityTokenPayload):
  | {
      grant: OrdinaryOwnerLaunch
      admitting: () => boolean
      current: () => boolean
    }
  | undefined {
  const grant = launches.get(principal.sessionId)
  if (!grant || !currentOrdinaryOwnerDelegation(principal)) {
    return undefined
  }
  const messageId = grant.messageId
  const original = grant.current
  const input = grant.inputCurrent
  return {
    grant,
    admitting: () =>
      launches.get(principal.sessionId) === grant &&
      grant.messageId === messageId &&
      currentOrdinaryOwnerDelegation(principal),
    current: () =>
      currentOrdinaryOwnerAuthority(
        principal.sessionId,
        () =>
          ordinaryOwnerBuild() &&
          !principal.tainted &&
          !sessionCapabilityTokens.expiredOrRevoked(principal) &&
          original() &&
          (input?.() ?? true)
      )
  }
}

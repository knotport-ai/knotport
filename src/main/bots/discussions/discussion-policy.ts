// Whose authority a discussion's turns and reports may run with.
import { enforcesToolConfinement } from '../shared-groups/non-owner-confinement-enforcement'
import type { ResolvedTurnToolPolicy } from '../shared-groups/non-owner-tool-policy'
import { hardensNonOwnerTurns } from '../../security/ordinary-owner-authority'

/** The other person's bot drives these runs, so none ever has the owner's authority, whatever the
 *  identity says. A regular build leaves tools to the model; one that cuts them off must have done so. */
export function assertDiscussionPolicy(policy: ResolvedTurnToolPolicy): void {
  if (policy.isOwnerRequest) {
    throw new Error("Refused a discussion run with its owner's authority.")
  }
  if (hardensNonOwnerTurns() && !(policy.confined && enforcesToolConfinement(policy))) {
    throw new Error('Refused an unconfined discussion run.')
  }
}

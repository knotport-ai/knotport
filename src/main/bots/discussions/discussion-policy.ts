// Whose authority a discussion's turns and reports may run with.
import type { ResolvedTurnToolPolicy } from '../shared-groups/non-owner-tool-policy'

/** The other person's bot drives these runs, so none ever has the owner's authority, whatever the
 *  identity says. Its tools are those of any other turn for someone else, on every agent alike. */
export function assertDiscussionPolicy(policy: ResolvedTurnToolPolicy): void {
  if (policy.isOwnerRequest || !policy.confined) {
    throw new Error("Refused a discussion run with its owner's authority.")
  }
}

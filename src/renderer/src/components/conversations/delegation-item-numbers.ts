// The number of each of a chat's delegations: the service's own where it counts them, else its place in
// the order they were made, the same for everyone who reads the same chat whatever its status is now.
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'

type Numbered = Pick<DelegationView, 'id' | 'createdAt' | 'itemNumber'>

export function delegationItemNumbers(
  delegations: readonly Numbered[]
): ReadonlyMap<string, number> {
  const made = (delegation: Numbered): number => Date.parse(delegation.createdAt) || 0
  return new Map(
    [...delegations]
      .sort(
        (left, right) =>
          made(left) - made(right) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
      )
      .map(({ id, itemNumber }, index) => [id, itemNumber ?? index + 1])
  )
}

// What the Nearby section, its comparison screen and the Requests rows draw. Times are epoch ms.
import type {
  NearbyRequest,
  NearbyState,
  NearbyStatus
} from '../../../../../shared/conversations/nearby-people'
import { isOpenNearbyStatus } from '../../../../../shared/conversations/nearby-people'
import type { PeopleSnapshot, PersonId, PersonView } from '../people-view-model'

export type NearbyRowView = { id: string; person: PersonView }

export type NearbyLaneView = {
  id: string
  person: PersonView
  direction: NearbyRequest['direction']
  status: NearbyStatus
  code: string
  expiresAt: number
  endedBy: NearbyRequest['endedBy']
}

export type NearbyView = {
  revision: number
  state: NearbyState
  /** When the visibility window closes, while it is open. */
  endsAt: number | null
  rows: readonly NearbyRowView[]
  lanes: readonly NearbyLaneView[]
}

/** The lane to show for a person: an open one first, else the one that ended last. */
export function laneForPerson(
  view: NearbyView | null,
  person: PersonId
): NearbyLaneView | undefined {
  const theirs = view?.lanes.filter((lane) => lane.person.id === person) ?? []
  return theirs.find((lane) => isOpenNearbyStatus(lane.status)) ?? theirs.at(-1)
}

/** The header and bell count only invitations that still need this person's decision. */
export function peopleWaitingCount(snapshot: PeopleSnapshot, view: NearbyView | null): number {
  if (snapshot.kind !== 'ready') {
    return 0
  }
  return (
    snapshot.incoming.length +
    (view?.lanes.filter((lane) => lane.direction === 'incoming' && lane.status === 'compare')
      .length ?? 0)
  )
}

/** The six digits as two groups of three, as both screens show them. */
export function formatNearbyCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code
}

/** Whole minutes and seconds left until `until`, never below zero. */
export function remainingParts(until: number, now: number): { minutes: number; seconds: number } {
  const total = Math.max(0, Math.ceil((until - now) / 1000))
  return { minutes: Math.floor(total / 60), seconds: total % 60 }
}

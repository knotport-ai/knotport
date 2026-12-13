// Nearby People (LAN, option A) as the renderer sees it; see docs/knotport/nearby-people-contract.md.
import type { Person } from './people'

export const NEARBY_CHANGED_CHANNEL = 'people:nearby:changed'

export type NearbyState = 'off' | 'starting' | 'visible' | 'denied' | 'unavailable'

export type NearbyStatus =
  | 'compare'
  | 'waiting-peer'
  | 'waiting-connection'
  | 'accepted'
  | 'declined'
  | 'cancelled'
  | 'expired'
  | 'mismatch'

export type NearbyDecision = 'match' | 'decline' | 'cancel' | 'mismatch'

/** Someone visible on this network, resolved through the service before it is shown. */
export type NearbyRow = { id: string; person: Person }

export type NearbyRequest = {
  id: string
  person: Person
  direction: 'incoming' | 'outgoing'
  status: NearbyStatus
  /** Six digits, leading zeros kept. */
  code: string
  /** Unix seconds. */
  expiresAt: number
  /** Who ended a terminal lane, relative to this viewer; null while it is open. */
  endedBy: 'self' | 'peer' | 'system' | null
}

export type NearbySnapshot = {
  revision: number
  state: NearbyState
  /** Unix seconds when the visibility window closes, while it is open. */
  expiresAt: number | null
  rows: NearbyRow[]
  /** Open lanes, and terminal ones for 30 seconds after they end. */
  requests: NearbyRequest[]
}

export type NearbyResult =
  | { ok: true }
  | { ok: false; error: 'unavailable' | 'expired' | 'offline' }

export type NearbyPeopleApi = {
  snapshot: () => Promise<NearbySnapshot>
  onChanged: (listener: (snapshot: NearbySnapshot) => void) => () => void
  setVisible: (input: { visible: boolean }) => Promise<NearbyResult>
  /** Resolves after the outgoing lane with its comparison code is in the snapshot. */
  request: (input: { id: string }) => Promise<NearbyResult>
  decide: (input: { id: string; decision: NearbyDecision }) => Promise<NearbyResult>
}

const OPEN_STATUSES: ReadonlySet<NearbyStatus> = new Set([
  'compare',
  'waiting-peer',
  'waiting-connection'
])

export function isOpenNearbyStatus(status: NearbyStatus): boolean {
  return OPEN_STATUSES.has(status)
}

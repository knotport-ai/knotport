// Where the Nearby views read from and act through: main's LAN discovery over
// `window.api.people.nearby`, absent on the web client. Fixtures supply their own source.
import { createContext } from 'react'
import type { PeopleApi } from '../../../../../preload/api/people/people-api'
import type {
  NearbyDecision,
  NearbyPeopleApi,
  NearbyResult,
  NearbySnapshot
} from '../../../../../shared/conversations/nearby-people'
import { personViewOf } from '../people-from-client'
import type { NearbyView } from './nearby-view-model'

export type NearbySource = {
  subscribe: (listener: () => void) => () => void
  /** Null until main's first snapshot; the same object until something changes. */
  getSnapshot: () => NearbyView | null
  /** Reads main's snapshot again, as after an account change. */
  resync: () => void
  setVisible: (visible: boolean) => Promise<NearbyResult>
  request: (rowId: string) => Promise<NearbyResult>
  decide: (laneId: string, decision: NearbyDecision) => Promise<NearbyResult>
}

const SECOND = 1000

export function nearbyViewOf(snapshot: NearbySnapshot): NearbyView {
  return {
    revision: snapshot.revision,
    state: snapshot.state,
    endsAt: snapshot.expiresAt === null ? null : snapshot.expiresAt * SECOND,
    rows: snapshot.rows.map((row) => ({ id: row.id, person: personViewOf(row.person) })),
    lanes: snapshot.requests.map((lane) => ({
      id: lane.id,
      person: personViewOf(lane.person),
      direction: lane.direction,
      status: lane.status,
      code: lane.code,
      expiresAt: lane.expiresAt * SECOND,
      endedBy: lane.endedBy
    }))
  }
}

export function clientNearbySource(api: NearbyPeopleApi): NearbySource {
  let view: NearbyView | null = null
  let started = false
  let reads = 0
  let pushedSinceRead = false
  const listeners = new Set<() => void>()
  const show = (next: NearbySnapshot): void => {
    view = nearbyViewOf(next)
    listeners.forEach((listener) => listener())
  }
  // A push applies only when newer; a read replaces the view unless a push landed while it was out,
  // since an account change may restart main's revisions.
  const apply = (next: NearbySnapshot): void => {
    if (!view || next.revision > view.revision) {
      show(next)
    }
  }
  const read = (): void => {
    const mine = ++reads
    pushedSinceRead = false
    void api.snapshot().then(
      (next) => (mine === reads && !pushedSinceRead ? show(next) : apply(next)),
      () => {}
    )
  }
  return {
    subscribe: (listener) => {
      if (!started) {
        started = true
        api.onChanged((next) => {
          pushedSinceRead = true
          apply(next)
        })
        read()
      }
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => view,
    resync: read,
    setVisible: (visible) => api.setVisible({ visible }),
    request: (id) => api.request({ id }),
    decide: (id, decision) => api.decide({ id, decision })
  }
}

let appSource: NearbySource | null | undefined

/** This window's source, or null where the preload offers no Nearby (web client, older main). */
export function appNearbySource(): NearbySource | null {
  if (appSource === undefined) {
    const api: { people?: PeopleApi & { nearby?: NearbyPeopleApi } } | undefined = window.api
    appSource = api?.people?.nearby ? clientNearbySource(api.people.nearby) : null
  }
  return appSource
}

/** A fixture's source; `null` hides Nearby as a client without it would. */
export const NearbySourceContext = createContext<NearbySource | null | undefined>(undefined)

// A Nearby source for fixtures: invented people on an imagined network, main's decisions simulated
// in memory with a short wait, so every visibility and comparison state can be shot.
import { useState } from 'react'
import { clientNearbySource, NearbySourceContext } from '@/components/people/nearby/nearby-source'
import type {
  NearbyDecision,
  NearbyPeopleApi,
  NearbyRequest,
  NearbyResult,
  NearbySnapshot,
  NearbyStatus
} from '../../../shared/conversations/nearby-people'
import { AccountIdSchema, type Person } from '../../../shared/conversations/people'

const NOW_SECONDS = Math.floor(Date.now() / 1000)
/** 4 min 18 sec left, as the mockup shows. */
export const WINDOW_LEFT = 258

export function nearbyPerson(index: number, name: string): Person {
  return {
    kind: 'person',
    id: AccountIdSchema.parse(`acct_nearby_${index}`),
    knotportId: null,
    name,
    avatar: { source: 'generated', style: 'glass', seed: `nearby-${index}-k${index * 17}` }
  }
}

export const MAYA = nearbyPerson(1, 'Maya Chen')
export const THEO = nearbyPerson(2, 'Theo Rivera')
export const LONG = nearbyPerson(3, 'Oluwaseun Adebayo-Richardson, product design')

export const CODE = '742913'

export function nearbySnapshot(change: Partial<NearbySnapshot> = {}): NearbySnapshot {
  return { revision: 1, state: 'off', expiresAt: null, rows: [], requests: [], ...change }
}

export function visibleSnapshot(people: Person[], change: Partial<NearbySnapshot> = {}) {
  return nearbySnapshot({
    state: 'visible',
    expiresAt: NOW_SECONDS + WINDOW_LEFT,
    rows: people.map((person, index) => ({ id: `row-${index + 1}`, person })),
    ...change
  })
}

export function lane(
  person: Person,
  direction: NearbyRequest['direction'],
  status: NearbyStatus = 'compare',
  endedBy: NearbyRequest['endedBy'] = null
): NearbyRequest {
  return {
    id: `lane-${person.id}`,
    person,
    direction,
    status,
    code: CODE,
    expiresAt: NOW_SECONDS + 240,
    endedBy
  }
}

export type FixtureNearbyBehavior = {
  /** What main answers when asked to start a request: settles, never settles, or refuses. */
  request?: 'ok' | 'hang' | NearbyResult
  decide?: 'ok' | 'hang' | NearbyResult
  /** What the other person does after you confirm. */
  peer?: 'match' | 'offline' | 'wait' | 'decline'
  /** A started request expires unanswered after this long. */
  expireAfterMs?: number
  /** Main ends the first lane on its own this long after mount, as the other person would. */
  endFirstLane?: { afterMs: number; status: NearbyStatus; endedBy: NearbyRequest['endedBy'] }
  /** The visibility window runs out this long after mount. */
  windowEndsAfterMs?: number
  delayMs?: number
}

function fixtureNearbyApi(
  initial: NearbySnapshot,
  behavior: FixtureNearbyBehavior
): NearbyPeopleApi {
  let snapshot = initial
  const listeners = new Set<(next: NearbySnapshot) => void>()
  const delay = behavior.delayMs ?? 300
  const publish = (change: (current: NearbySnapshot) => Partial<NearbySnapshot>): void => {
    snapshot = { ...snapshot, ...change(snapshot), revision: snapshot.revision + 1 }
    listeners.forEach((listener) => listener(snapshot))
  }
  const setLane = (id: string, status: NearbyStatus, endedBy: NearbyRequest['endedBy']): void =>
    publish((current) => ({
      requests: current.requests.map((each) =>
        each.id === id ? { ...each, status, endedBy } : each
      )
    }))
  const later = (run: () => void, ms = delay): void => void setTimeout(run, ms)
  let started = false
  const start = (): void => {
    if (started) {
      return
    }
    started = true
    const { endFirstLane, windowEndsAfterMs } = behavior
    if (endFirstLane && snapshot.requests[0]) {
      const first = snapshot.requests[0].id
      later(() => setLane(first, endFirstLane.status, endFirstLane.endedBy), endFirstLane.afterMs)
    }
    if (windowEndsAfterMs !== undefined) {
      later(() => publish(() => ({ state: 'off', expiresAt: null, rows: [] })), windowEndsAfterMs)
    }
  }
  const answer = (
    outcome: 'ok' | 'hang' | NearbyResult | undefined,
    run: () => void
  ): Promise<NearbyResult> => {
    if (outcome === 'hang') {
      return new Promise(() => {})
    }
    return new Promise((resolve) =>
      later(() => {
        if (outcome === undefined || outcome === 'ok' || outcome.ok) {
          run()
          resolve({ ok: true })
        } else {
          resolve(outcome)
        }
      })
    )
  }
  return {
    snapshot: () => {
      start()
      return Promise.resolve(snapshot)
    },
    onChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setVisible: ({ visible }) => {
      if (visible) {
        publish(() => ({ state: 'starting' }))
      }
      return answer('ok', () =>
        publish(() =>
          visible
            ? { state: 'visible', expiresAt: Math.floor(Date.now() / 1000) + 300 }
            : { state: 'off', expiresAt: null, rows: [] }
        )
      )
    },
    request: ({ id }) =>
      answer(behavior.request, () => {
        const row = snapshot.rows.find((each) => each.id === id)
        if (row) {
          const opened = lane(row.person, 'outgoing')
          publish((current) => ({ requests: [...current.requests, opened] }))
          if (behavior.expireAfterMs !== undefined) {
            later(() => setLane(opened.id, 'expired', 'system'), behavior.expireAfterMs)
          }
        }
      }),
    decide: ({ id, decision }) => answer(behavior.decide, () => respond(id, decision))
  }

  function respond(id: string, decision: NearbyDecision): void {
    if (decision === 'mismatch') {
      setLane(id, 'mismatch', 'self')
    } else if (decision !== 'match') {
      setLane(id, decision === 'decline' ? 'declined' : 'cancelled', 'self')
    } else {
      setLane(id, 'waiting-peer', null)
      const peer = behavior.peer ?? 'wait'
      if (peer === 'match') {
        later(() => setLane(id, 'accepted', 'system'), delay * 2)
      } else if (peer === 'offline') {
        later(() => setLane(id, 'waiting-connection', null), delay * 2)
      } else if (peer === 'decline') {
        later(() => {
          const ours = snapshot.requests.find((each) => each.id === id)
          setLane(id, ours?.direction === 'incoming' ? 'cancelled' : 'declined', 'peer')
        }, delay * 2)
      }
    }
  }
}

/** Supplies a fixture Nearby made once for this mount, through the same adapter main's API uses. */
const NO_BEHAVIOR: FixtureNearbyBehavior = {}

export function FixtureNearby({
  snapshot,
  behavior = NO_BEHAVIOR,
  children
}: {
  snapshot: NearbySnapshot | null
  behavior?: FixtureNearbyBehavior
  children: React.ReactNode
}): React.JSX.Element {
  const [source] = useState(() =>
    snapshot ? clientNearbySource(fixtureNearbyApi(snapshot, behavior)) : null
  )
  return <NearbySourceContext.Provider value={source}>{children}</NearbySourceContext.Provider>
}

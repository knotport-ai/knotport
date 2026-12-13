// The hook the Nearby views read: main's snapshot plus each action's pending and failed state, kept
// per source so the Add a person popover and the Requests popover agree.
import { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { translate } from '@/i18n/i18n'
import type {
  NearbyDecision,
  NearbyResult
} from '../../../../../shared/conversations/nearby-people'
import { isOpenNearbyStatus } from '../../../../../shared/conversations/nearby-people'
import type { PersonId } from '../people-view-model'
import { appNearbySource, NearbySourceContext, type NearbySource } from './nearby-source'
import type { NearbyLaneView, NearbyRowView, NearbyView } from './nearby-view-model'

export type NearbyPending = { kind: 'pending' } | { kind: 'failed'; message: string }

export type NearbyActivity = {
  /** The switch's save in flight, or why it failed. */
  visibility: { on: boolean; state: NearbyPending } | null
  /** A request being set up with a nearby person, keyed by their account. */
  requests: ReadonlyMap<PersonId, NearbyPending>
  decisions: ReadonlyMap<string, { decision: NearbyDecision; state: NearbyPending }>
}

export type NearbyActions = {
  setVisible: (visible: boolean) => void
  /** Resolves once the outgoing lane is in the snapshot, or with false when it failed. */
  request: (row: NearbyRowView) => Promise<boolean>
  decide: (lane: NearbyLaneView, decision: NearbyDecision) => void
  /** Leaving a request still connecting: once its lane exists, cancel it. Clears a failure. */
  abandonRequest: (person: PersonId) => void
}

export type Nearby = {
  view: NearbyView | null
  activity: NearbyActivity
  actions: NearbyActions
}

const IDLE: NearbyActivity = { visibility: null, requests: new Map(), decisions: new Map() }

type ActivityStore = {
  get: () => NearbyActivity
  subscribe: (listener: () => void) => () => void
  actions: NearbyActions
}

const stores = new WeakMap<NearbySource, ActivityStore>()

function withEntry<K, V>(map: ReadonlyMap<K, V>, key: K, value: V | null): ReadonlyMap<K, V> {
  const next = new Map(map)
  if (value === null) {
    next.delete(key)
  } else {
    next.set(key, value)
  }
  return next
}

type Action = 'visible' | 'request' | 'decide'

function failureSentence(error: NearbyResult & { ok: false }, action: Action): string {
  switch (error.error) {
    case 'offline':
      return translate(
        'people.nearby.error.offline',
        'Can’t reach Knotport. Try again when you’re online.'
      )
    case 'expired':
      return action === 'decide'
        ? translate('people.nearby.error.requestExpired', 'This request expired.')
        : translate('people.nearby.error.windowEnded', 'Visibility ended. Turn it on to try again.')
    case 'unavailable':
      return action === 'request'
        ? translate('people.nearby.error.goneAway', 'They’re no longer visible on this network.')
        : action === 'decide'
          ? translate('people.nearby.error.closed', 'This request is no longer open.')
          : translate('people.nearby.error.unavailable', 'Nearby isn’t available on this network.')
  }
}

const UNEXPECTED = (): string =>
  translate('people.nearby.error.unexpected', 'Something went wrong. Try again.')

function createActivityStore(source: NearbySource): ActivityStore {
  let activity = IDLE
  const abandoned = new Set<PersonId>()
  const listeners = new Set<() => void>()
  const set = (update: (current: NearbyActivity) => NearbyActivity): void => {
    activity = update(activity)
    listeners.forEach((listener) => listener())
  }
  const settle = (
    run: () => Promise<NearbyResult>,
    action: Action,
    done: (state: NearbyPending | null) => void
  ): Promise<boolean> =>
    run().then(
      (result) => {
        done(result.ok ? null : { kind: 'failed', message: failureSentence(result, action) })
        return result.ok
      },
      () => {
        done({ kind: 'failed', message: UNEXPECTED() })
        return false
      }
    )

  const actions: NearbyActions = {
    setVisible: (on) => {
      if (activity.visibility?.state.kind === 'pending') {
        return
      }
      set((a) => ({ ...a, visibility: { on, state: { kind: 'pending' } } }))
      void settle(
        () => source.setVisible(on),
        'visible',
        (state) => set((a) => ({ ...a, visibility: state ? { on, state } : null }))
      )
    },
    request: (row) => {
      const person = row.person.id
      if (activity.requests.get(person)?.kind === 'pending') {
        return Promise.resolve(false)
      }
      abandoned.delete(person)
      set((a) => ({ ...a, requests: withEntry(a.requests, person, { kind: 'pending' }) }))
      return settle(
        () => source.request(row.id),
        'request',
        (state) => set((a) => ({ ...a, requests: withEntry(a.requests, person, state) }))
      ).then((ok) => {
        if (ok && abandoned.delete(person)) {
          const lane = source
            .getSnapshot()
            ?.lanes.find(
              (each) =>
                each.person.id === person &&
                each.direction === 'outgoing' &&
                isOpenNearbyStatus(each.status)
            )
          if (lane) {
            actions.decide(lane, 'cancel')
          }
        }
        return ok
      })
    },
    decide: (lane, decision) => {
      if (activity.decisions.get(lane.id)?.state.kind === 'pending') {
        return
      }
      set((a) => ({
        ...a,
        decisions: withEntry(a.decisions, lane.id, { decision, state: { kind: 'pending' } })
      }))
      void settle(
        () => source.decide(lane.id, decision),
        'decide',
        (state) =>
          set((a) => ({
            ...a,
            decisions: withEntry(a.decisions, lane.id, state ? { decision, state } : null)
          }))
      )
    },
    abandonRequest: (person) => {
      const state = activity.requests.get(person)?.kind
      if (state === 'pending') {
        abandoned.add(person)
      } else if (state === 'failed') {
        set((a) => ({ ...a, requests: withEntry(a.requests, person, null) }))
      }
    }
  }

  return {
    get: () => activity,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    actions
  }
}

function activityStore(source: NearbySource): ActivityStore {
  let store = stores.get(source)
  if (!store) {
    store = createActivityStore(source)
    stores.set(source, store)
  }
  return store
}

const NO_SOURCE: NearbySource = {
  subscribe: () => () => {},
  getSnapshot: () => null,
  resync: () => {},
  setVisible: () => Promise.resolve({ ok: false, error: 'unavailable' }),
  request: () => Promise.resolve({ ok: false, error: 'unavailable' }),
  decide: () => Promise.resolve({ ok: false, error: 'unavailable' })
}

/** Null where this client offers no Nearby. Call once per People section and pass it down:
 *  a change of `accountId` re-reads main's snapshot. */
export function useNearby(accountId: PersonId | null): Nearby | null {
  const provided = useContext(NearbySourceContext)
  const source = provided === undefined ? appNearbySource() : provided
  const live = source ?? NO_SOURCE
  const view = useSyncExternalStore(live.subscribe, live.getSnapshot)
  const store = activityStore(live)
  const activity = useSyncExternalStore(store.subscribe, store.get)
  const lastAccount = useRef(accountId)
  useEffect(() => {
    if (accountId && lastAccount.current && accountId !== lastAccount.current) {
      live.resync()
    }
    lastAccount.current = accountId
  }, [accountId, live])
  return useMemo(
    () => (source ? { view, activity, actions: store.actions } : null),
    [source, view, activity, store]
  )
}

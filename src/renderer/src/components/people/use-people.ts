// The one hook the People views read: the source's snapshot, plus each action's pending and failed
// state, kept per source so a row, a popover and a person's page agree and survive closing.
import { useContext, useMemo, useSyncExternalStore } from 'react'
import { translate } from '@/i18n/i18n'
import type {
  ContactLocalNote,
  ContactProfileDetails
} from '../../../../shared/conversations/people'
import { appPeopleSource, PeopleSourceContext, type PeopleSource } from './people-source'
import {
  normalizeKnotportId,
  sortContacts,
  type ContactRequestView,
  type ContactView,
  type FoundPerson,
  type PeopleSnapshot,
  type PersonId
} from './people-view-model'

export { normalizeKnotportId, sortContacts }

export type Pending = { kind: 'pending' } | { kind: 'failed'; message: string }

export type AddPersonState =
  | { step: 'typing' }
  | { step: 'searching'; query: string }
  | { step: 'not-found'; query: string }
  | { step: 'search-failed'; query: string; message: string }
  | { step: 'found'; query: string; found: FoundPerson }
  | { step: 'sending'; query: string; found: FoundPerson }
  | { step: 'sent'; query: string; found: FoundPerson }
  /** They had already asked you, so the send made you contacts at once. */
  | { step: 'now-contacts'; query: string; found: FoundPerson }
  | { step: 'send-failed'; query: string; found: FoundPerson; message: string }

export type PeopleActivity = {
  addPerson: AddPersonState
  /** An answer on its way, or the one that failed. */
  requests: ReadonlyMap<string, { answer: 'accept' | 'reject'; state: Pending }>
  /** The switch shows `on` while it saves; a failure shows the saved value again. */
  agentAccess: ReadonlyMap<PersonId, { on: boolean; state: Pending }>
  cardAccess: ReadonlyMap<PersonId, { on: boolean; state: Pending }>
  removals: ReadonlyMap<PersonId, Pending>
}

export type PeopleActions = {
  /** Reads contacts, requests and presence now, as when the section or Requests opens; settles with that read. */
  refresh: () => void | Promise<void>
  find: (query: string) => void
  /** Sends a request to the person found, with an optional note. */
  send: (note: string) => void
  resetAddPerson: () => void
  answer: (request: ContactRequestView, answer: 'accept' | 'reject') => void
  accept: (request: ContactRequestView) => void
  decline: (request: ContactRequestView) => void
  setUseMyAgents: (contact: ContactView, on: boolean) => void
  setSeeMyCard: (contact: ContactView, on: boolean) => void
  setContactNote: (
    contact: ContactView,
    input: { remark: string; note: string }
  ) => Promise<ContactLocalNote | null>
  loadContactProfile: (contact: ContactView) => Promise<ContactProfileDetails>
  remove: (contact: ContactView) => Promise<boolean>
}

export type People = {
  snapshot: PeopleSnapshot
  activity: PeopleActivity
  actions: PeopleActions
}

const IDLE: PeopleActivity = {
  addPerson: { step: 'typing' },
  requests: new Map(),
  agentAccess: new Map(),
  cardAccess: new Map(),
  removals: new Map()
}

type ActivityStore = {
  get: () => PeopleActivity
  subscribe: (listener: () => void) => () => void
  actions: PeopleActions
}

const stores = new WeakMap<PeopleSource, ActivityStore>()

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function withEntry<K, V>(map: ReadonlyMap<K, V>, key: K, value: V | null): ReadonlyMap<K, V> {
  const next = new Map(map)
  if (value === null) {
    next.delete(key)
  } else {
    next.set(key, value)
  }
  return next
}

function createActivityStore(source: PeopleSource): ActivityStore {
  let activity = IDLE
  const listeners = new Set<() => void>()
  const set = (update: (current: PeopleActivity) => PeopleActivity): void => {
    activity = update(activity)
    listeners.forEach((listener) => listener())
  }
  const setAddPerson = (next: AddPersonState): void => set((a) => ({ ...a, addPerson: next }))

  const updateAccess = (
    kind: 'agentAccess' | 'cardAccess',
    contact: ContactView,
    on: boolean,
    write: ((person: PersonId, allowed: boolean) => Promise<void>) | undefined
  ): void => {
    if (!write || activity[kind].get(contact.id)?.state.kind === 'pending') {
      return
    }
    set((a) => ({
      ...a,
      [kind]: withEntry(a[kind], contact.id, { on, state: { kind: 'pending' } })
    }))
    write(contact.id, on).then(
      () => set((a) => ({ ...a, [kind]: withEntry(a[kind], contact.id, null) })),
      (error: unknown) =>
        set((a) => ({
          ...a,
          [kind]: withEntry(a[kind], contact.id, {
            on: !on,
            state: {
              kind: 'failed',
              message: errorMessage(error, translate('people.card.saveFailed', 'Could not save.'))
            }
          })
        }))
    )
  }

  const actions: PeopleActions = {
    refresh: () => source.refresh(),
    find: (query) => {
      const id = normalizeKnotportId(query)
      if (id === null) {
        setAddPerson({
          step: 'search-failed',
          query,
          message: translate('people.add.invalidId', 'Enter a Knotport ID.')
        })
        return
      }
      setAddPerson({ step: 'searching', query })
      // A newer search or an edit replaces this one; its answer then lands nowhere.
      const current = (): boolean =>
        activity.addPerson.step === 'searching' && activity.addPerson.query === query
      source.findPerson(id).then(
        (found) => {
          if (current()) {
            setAddPerson(found ? { step: 'found', query, found } : { step: 'not-found', query })
          }
        },
        (error: unknown) => {
          if (current()) {
            setAddPerson({
              step: 'search-failed',
              query,
              message: errorMessage(error, translate('people.add.searchFailed', 'Search failed.'))
            })
          }
        }
      )
    },
    send: (note) => {
      const state = activity.addPerson
      if (
        (state.step !== 'found' && state.step !== 'send-failed') ||
        state.found.relation !== 'none'
      ) {
        return
      }
      const { query, found } = state
      setAddPerson({ step: 'sending', query, found })
      const trimmed = note.trim()
      source.sendRequest(found.person.id, trimmed || null).then(
        (outcome) =>
          setAddPerson(
            // They had asked first, so you are contacts now: say so rather than "sent".
            outcome === 'contacts'
              ? { step: 'now-contacts', query, found }
              : { step: 'sent', query, found }
          ),
        (error: unknown) =>
          setAddPerson({
            step: 'send-failed',
            query,
            found,
            message: errorMessage(
              error,
              translate('people.add.sendFailed', 'Could not send the request.')
            )
          })
      )
    },
    resetAddPerson: () => setAddPerson({ step: 'typing' }),
    answer: (request, answer) => {
      if (activity.requests.get(request.id)?.state.kind === 'pending') {
        return
      }
      set((a) => ({
        ...a,
        requests: withEntry(a.requests, request.id, { answer, state: { kind: 'pending' } })
      }))
      source.answerRequest(request.id, answer).then(
        () => set((a) => ({ ...a, requests: withEntry(a.requests, request.id, null) })),
        (error: unknown) =>
          set((a) => ({
            ...a,
            requests: withEntry(a.requests, request.id, {
              answer,
              state: {
                kind: 'failed',
                message: errorMessage(
                  error,
                  answer === 'accept'
                    ? translate('people.requests.acceptFailed', 'Could not accept.')
                    : translate('people.requests.rejectFailed', 'Could not reject.')
                )
              }
            })
          }))
      )
    },
    accept: (request) => actions.answer(request, 'accept'),
    decline: (request) => actions.answer(request, 'reject'),
    setUseMyAgents: (contact, on) =>
      updateAccess('agentAccess', contact, on, source.setUseMyAgents),
    setSeeMyCard: (contact, on) => updateAccess('cardAccess', contact, on, source.setSeeMyCard),
    setContactNote: async (contact, input) =>
      source.setContactNote ? source.setContactNote(contact.id, input) : null,
    loadContactProfile: async (contact) =>
      source.getContactProfile
        ? source.getContactProfile(contact.id)
        : {
            accountId: contact.id,
            knotportId: contact.handle?.replace(/^@/, '') ?? null,
            displayName: contact.name,
            avatar:
              contact.face.kind === 'picture'
                ? { source: 'uploaded', uploadedAsset: contact.face.src }
                : { source: 'generated', seed: contact.face.seed },
            about: contact.description ?? null,
            location: null,
            timeZone: null,
            website: null,
            isContact: true,
            isSelf: false,
            cardAccess: true,
            profileCard: null
          },
    remove: (contact) => {
      set((a) => ({ ...a, removals: withEntry(a.removals, contact.id, { kind: 'pending' }) }))
      return source.removeContact(contact.id).then(
        () => {
          set((a) => ({ ...a, removals: withEntry(a.removals, contact.id, null) }))
          return true
        },
        (error: unknown) => {
          set((a) => ({
            ...a,
            removals: withEntry(a.removals, contact.id, {
              kind: 'failed',
              message: errorMessage(
                error,
                translate('people.card.removeFailed', 'Could not remove this contact.')
              )
            })
          }))
          return false
        }
      )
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

function activityStore(source: PeopleSource): ActivityStore {
  let store = stores.get(source)
  if (!store) {
    store = createActivityStore(source)
    stores.set(source, store)
  }
  return store
}

export function usePeople(): People {
  const source = useContext(PeopleSourceContext) ?? appPeopleSource()
  const snapshot = useSyncExternalStore(source.subscribe, source.getSnapshot)
  const store = activityStore(source)
  const activity = useSyncExternalStore(store.subscribe, store.get)
  return useMemo(
    () => ({ snapshot, activity, actions: store.actions }),
    [snapshot, activity, store]
  )
}

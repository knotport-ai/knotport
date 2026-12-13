// A People source for fixtures: invented people held in memory, each action settling after a short
// wait, failing, or never settling, so every pending and failed state can be shot.
import { useState } from 'react'
import { PeopleSourceContext, type PeopleSource } from '@/components/people/people-source'
import type {
  ContactRequestView,
  ContactView,
  FoundPerson,
  PeopleSnapshot,
  PersonView,
  Presence,
  ReadyPeopleSnapshot
} from '@/components/people/people-view-model'
import { AccountIdSchema, ContactRequestIdSchema } from '../../../shared/conversations/people'

export const FIXTURE_NOW = Date.now()
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const FIRST = [
  'Ada',
  'Bram',
  'Cleo',
  'Dov',
  'Elin',
  'Femi',
  'Gus',
  'Hana',
  'Ivo',
  'Juno',
  'Kai',
  'Lior',
  'Mina',
  'Nils',
  'Odile',
  'Pax',
  'Quinn',
  'Rumi',
  'Saoirse',
  'Tavi'
]
const LAST = [
  'Moss',
  'Ferro',
  'Varga',
  'Ashby',
  'Quill',
  'Okoro',
  'Lund',
  'Sato',
  'Brandt',
  'Reyes',
  'Holm',
  'Dahl',
  'Novak',
  'Ibarra',
  'Kask',
  'Pell',
  'Rowe',
  'Tamm',
  'Vale',
  'Wren'
]
const LONG_NAMES = [
  'Maximiliana Theodora Castellanos-Whitfield',
  'Oluwaseun Adebayo-Richardson, product design',
  'Kristoffer Montgomery-Achterberg van der Linden',
  'Anneliese Bernadette Featherstonehaugh'
]

// Their own picture: original art drawn here, a hill under a low sun.
const PICTURE = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f59e0b"/><stop offset="1" stop-color="#be185d"/></linearGradient></defs><rect width="64" height="64" fill="url(#s)"/><circle cx="40" cy="30" r="10" fill="#fde68a"/><path d="M0 50 Q20 34 40 46 T64 42 V64 H0Z" fill="#312e81"/></svg>'
)}`

function presenceAt(index: number): Presence {
  switch (index % 6) {
    case 0:
    case 3:
      return { kind: 'online' }
    case 1:
      return { kind: 'offline', lastSeenAt: FIXTURE_NOW - (4 + index) * MINUTE }
    case 2:
      return { kind: 'offline', lastSeenAt: FIXTURE_NOW - 3 * HOUR }
    case 4:
      return { kind: 'offline', lastSeenAt: FIXTURE_NOW - 30 * HOUR }
    default:
      return { kind: 'offline', lastSeenAt: null }
  }
}

function handleAt(index: number): string {
  return `@${String(310_000_000 + index * 7_919_013).slice(0, 9)}`
}

/** An invented person; the seed is opaque, as the account's would be. */
export function fixturePerson(index: number, name: string): PersonView {
  return {
    id: AccountIdSchema.parse(`acct_fixture_${index}`),
    name,
    handle: handleAt(index),
    face:
      index === 2
        ? { kind: 'picture', src: PICTURE }
        : { kind: 'generated', seed: `s${index}-q7x${index * 31}` }
  }
}

/** `count` contacts; `longNames` puts four very long names among them. Two share a name, and differ. */
export function fixtureContacts(count: number, { longNames = false } = {}): ContactView[] {
  return Array.from({ length: count }, (_, index) => {
    const name =
      longNames && index % 9 === 4
        ? LONG_NAMES[Math.floor(index / 9) % LONG_NAMES.length]!
        : index === 4 && !longNames
          ? 'Ada Moss'
          : `${FIRST[index % FIRST.length]} ${LAST[(index * 7) % LAST.length]}`
    return {
      ...fixturePerson(index, name),
      presence: presenceAt(index),
      agentsAllowed: index % 4 !== 1
    }
  })
}

export function fixtureRequest(
  index: number,
  name: string,
  direction: 'incoming' | 'outgoing',
  note: string | null
): ContactRequestView {
  return {
    id: ContactRequestIdSchema.parse(`req_fixture_${index}`),
    direction,
    person: fixturePerson(100 + index, name),
    note,
    sentAt: FIXTURE_NOW - (index + 1) * HOUR
  }
}

export const THREE_WAITING: ContactRequestView[] = [
  fixtureRequest(
    1,
    'Rumi Okoro',
    'incoming',
    'Hi, we met at the planning review. I would like to bring my research agent into our project chats.'
  ),
  fixtureRequest(2, 'Saoirse Kask-Ibarra, data platform', 'incoming', null),
  fixtureRequest(3, 'Tavi Holm', 'incoming', 'From the release channel.')
]

export const MY_HANDLE = '@204817736'

export function readySnapshot(
  contacts: readonly ContactView[],
  {
    incoming = [],
    outgoing = [],
    connection = 'connected'
  }: Partial<Pick<ReadyPeopleSnapshot, 'incoming' | 'outgoing' | 'connection'>> = {}
): PeopleSnapshot {
  return {
    kind: 'ready',
    connection,
    accountId: AccountIdSchema.parse('acct_fixture_self'),
    myHandle: MY_HANDLE,
    contacts,
    incoming,
    outgoing
  }
}

export type FixtureOutcome = 'ok' | 'hang' | 'fail'

export type FixturePeopleBehavior = {
  find?: FixtureOutcome
  send?: FixtureOutcome
  answer?: FixtureOutcome
  agents?: FixtureOutcome
  remove?: FixtureOutcome
  /** People a Knotport ID finds, by ID without its '@'. */
  directory?: Record<string, PersonView>
  delayMs?: number
}

const FAILURES: Record<keyof Omit<FixturePeopleBehavior, 'directory' | 'delayMs'>, string> = {
  find: 'Knotport could not reach the sync service.',
  send: 'The request did not go through.',
  answer: 'The sync service did not answer.',
  agents: 'Could not save.',
  remove: 'Could not remove this contact.'
}

export function createFixturePeopleSource(
  initial: PeopleSnapshot,
  behavior: FixturePeopleBehavior = {}
): PeopleSource {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const update = (change: (ready: ReadyPeopleSnapshot) => PeopleSnapshot): void => {
    if (snapshot.kind === 'ready') {
      snapshot = change(snapshot)
      listeners.forEach((listener) => listener())
    }
  }
  const settle = <T,>(action: keyof typeof FAILURES, run: () => T): Promise<T> => {
    const outcome = behavior[action] ?? 'ok'
    if (outcome === 'hang') {
      return new Promise<T>(() => {})
    }
    return new Promise<T>((resolve, reject) =>
      setTimeout(
        () => (outcome === 'fail' ? reject(new Error(FAILURES[action])) : resolve(run())),
        behavior.delayMs ?? 400
      )
    )
  }
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    refresh: () => {},
    findPerson: (id) =>
      settle('find', (): FoundPerson | null => {
        const person = behavior.directory?.[id.toLowerCase()]
        if (!person || snapshot.kind !== 'ready') {
          return null
        }
        const relation =
          person.handle === snapshot.myHandle
            ? 'self'
            : snapshot.contacts.some((contact) => contact.id === person.id)
              ? 'contact'
              : snapshot.outgoing.some((request) => request.person.id === person.id)
                ? 'requested'
                : 'none'
        return { person, relation }
      }),
    sendRequest: (personId, note) =>
      settle('send', (): 'requested' | 'contacts' => {
        const person = Object.values(behavior.directory ?? {}).find((each) => each.id === personId)
        const asked =
          snapshot.kind === 'ready' &&
          snapshot.incoming.find((request) => request.person.id === personId)
        // They had asked first: the send accepts theirs, as the service does.
        if (person && asked) {
          update((ready) => ({
            ...ready,
            incoming: ready.incoming.filter((request) => request !== asked),
            contacts: [
              ...ready.contacts,
              { ...person, presence: { kind: 'online' }, agentsAllowed: true }
            ]
          }))
          return 'contacts'
        }
        if (person) {
          update((ready) => ({
            ...ready,
            outgoing: [
              ...ready.outgoing,
              {
                id: ContactRequestIdSchema.parse(`req_sent_${personId}`),
                direction: 'outgoing',
                person,
                note,
                sentAt: Date.now()
              }
            ]
          }))
        }
        return 'requested'
      }),
    answerRequest: (requestId, answer) =>
      settle('answer', () =>
        update((ready) => {
          const request = ready.incoming.find((each) => each.id === requestId)
          return {
            ...ready,
            incoming: ready.incoming.filter((each) => each.id !== requestId),
            contacts:
              request && answer === 'accept'
                ? [
                    ...ready.contacts,
                    { ...request.person, presence: { kind: 'online' }, agentsAllowed: true }
                  ]
                : ready.contacts
          }
        })
      ),
    setUseMyAgents: (personId, on) =>
      settle('agents', () =>
        update((ready) => ({
          ...ready,
          contacts: ready.contacts.map((contact) =>
            contact.id === personId ? { ...contact, agentsAllowed: on } : contact
          )
        }))
      ),
    setSeeMyCard: (personId, on) =>
      settle('agents', () =>
        update((ready) => ({
          ...ready,
          contacts: ready.contacts.map((contact) =>
            contact.id === personId ? { ...contact, cardAllowed: on } : contact
          )
        }))
      ),
    setContactNote: (personId, input) =>
      Promise.resolve().then(() => {
        const remark = input.remark.trim()
        const note = input.note.trim()
        const saved = remark || note ? { remark, note, updatedAt: Date.now() } : null
        update((ready) => ({
          ...ready,
          contacts: ready.contacts.map((contact) =>
            contact.id === personId
              ? { ...contact, remark: remark || null, note: note || null }
              : contact
          )
        }))
        return saved
      }),
    removeContact: (personId) =>
      settle('remove', () =>
        update((ready) => ({
          ...ready,
          contacts: ready.contacts.filter((contact) => contact.id !== personId)
        }))
      )
  }
}

/** Supplies a fixture source made once for this mount, so one fixture's actions stay its own. */
export function FixturePeople({
  snapshot,
  behavior,
  children
}: {
  snapshot: PeopleSnapshot
  behavior?: FixturePeopleBehavior
  children: React.ReactNode
}): React.JSX.Element {
  const [source] = useState(() => createFixturePeopleSource(snapshot, behavior))
  return <PeopleSourceContext.Provider value={source}>{children}</PeopleSourceContext.Provider>
}

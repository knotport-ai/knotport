// Where the People views read from and act through: the main-process contacts and direct-chat clients
// over `window.api.people` and `window.api.chat`. Fixtures supply their own source through the context.
import { createContext } from 'react'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import type { PeopleApi } from '../../../../preload/api/people/people-api'
import type { ChatSnapshot } from '../../../../shared/conversations/chat-view'
import type {
  ContactLocalNote,
  ContactProfileDetails,
  ContactRequestId,
  PeopleResult,
  PeopleSnapshot as ClientSnapshot
} from '../../../../shared/conversations/people'
import {
  peopleErrorSentence,
  peopleViewOf,
  personViewOf,
  relationOf,
  type PeopleAction
} from './people-from-client'
import type { FoundPerson, PeopleSnapshot, PersonId } from './people-view-model'
import { shareStructure } from './chat-snapshot-sharing'

export type PeopleSource = {
  subscribe: (listener: () => void) => () => void
  /** The same object until something changes. */
  getSnapshot: () => PeopleSnapshot
  /**
   * Reads contacts, requests and presence now instead of at the next poll. Settles when that read does,
   * so a Try again can show it is reading.
   */
  refresh: () => void | Promise<void>
  /** Null when no account has that Knotport ID. */
  findPerson: (handle: string) => Promise<FoundPerson | null>
  /** `contacts` when they had already asked you, or you already were contacts. */
  sendRequest: (person: PersonId, note: string | null) => Promise<'requested' | 'contacts'>
  answerRequest: (request: ContactRequestId, answer: 'accept' | 'reject') => Promise<void>
  setUseMyAgents: (person: PersonId, on: boolean) => Promise<void>
  setSeeMyCard?: (person: PersonId, on: boolean) => Promise<void>
  setContactNote?: (
    person: PersonId,
    input: { remark: string; note: string }
  ) => Promise<ContactLocalNote | null>
  getContactProfile?: (person: PersonId) => Promise<ContactProfileDetails>
  removeContact: (person: PersonId) => Promise<void>
}

/** Throws the refusal as a sentence, so the views show it as it is. */
function valueOf<T>(result: PeopleResult<T>, action: PeopleAction): T {
  if (!result.ok) {
    throw new Error(peopleErrorSentence(result.error, action))
  }
  return result.value
}

export function clientPeopleSource(api: PeopleApi, chatApi?: ChatApi): PeopleSource {
  let client: ClientSnapshot = { status: 'off' }
  let chat: ChatSnapshot = { status: 'off' }
  let view = peopleViewOf(client, chat)
  let started = false
  let heardPeople = false
  let heardChat = false
  const listeners = new Set<() => void>()
  const emit = (): void => {
    // Keep unchanged contacts identical, so a chat tick elsewhere does not re-render an open chat.
    const next = shareStructure(view, peopleViewOf(client, chat))
    if (next === view) {
      return
    }
    view = next
    listeners.forEach((listener) => listener())
  }
  const start = (): void => {
    if (started) {
      return
    }
    started = true
    api.onChanged((next) => {
      heardPeople = true
      client = next
      emit()
    })
    void api.snapshot().then((first) => {
      if (!heardPeople) {
        client = first
        emit()
      }
    })
    if (chatApi) {
      chatApi.onChanged((event) => {
        heardChat = true
        chat = event.snapshot
        emit()
      })
      void chatApi.snapshot().then((first) => {
        if (!heardChat) {
          chat = first
          emit()
        }
      })
    }
  }
  return {
    subscribe: (listener) => {
      start()
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => view,
    refresh: () => api.refresh(),
    findPerson: async (handle) => {
      const found = await api.lookUp({ knotportId: handle })
      if (!found.ok && found.error.kind === 'not-found') {
        return null
      }
      const person = valueOf(found, 'find')
      return { person: personViewOf(person), relation: relationOf(person.id, client) }
    },
    sendRequest: async (to, note) => valueOf(await api.sendRequest({ to, note }), 'send').kind,
    answerRequest: async (request, answer) => {
      const answered =
        answer === 'accept' ? await api.accept({ request }) : await api.decline({ request })
      valueOf(answered, answer)
    },
    setUseMyAgents: async (person, agentAccess) => {
      valueOf(await api.setPermissions({ person, agentAccess }), 'agents')
    },
    setSeeMyCard: async (person, cardAccess) => {
      valueOf(await api.setPermissions({ person, cardAccess }), 'agents')
    },
    setContactNote: async (person, input) =>
      valueOf(await api.setContactNote({ person, ...input }), 'agents'),
    getContactProfile: async (person) => valueOf(await api.contactProfile({ person }), 'find'),
    removeContact: async (person) => {
      valueOf(await api.remove({ person }), 'remove')
    }
  }
}

const OFF_SNAPSHOT: PeopleSnapshot = { kind: 'off' }
const off = (): Promise<never> =>
  Promise.reject(new Error(peopleErrorSentence({ kind: 'off' }, 'send')))

/** A client without the contacts client, such as the web client: People is absent. */
const offPeopleSource: PeopleSource = {
  subscribe: () => () => {},
  getSnapshot: () => OFF_SNAPSHOT,
  refresh: () => {},
  findPerson: off,
  sendRequest: off,
  answerRequest: off,
  setUseMyAgents: off,
  setSeeMyCard: off,
  setContactNote: off,
  getContactProfile: off,
  removeContact: off
}

let appSource: PeopleSource | null = null

/** This window's source, made on first use: the contacts client where the preload offers it. */
export function appPeopleSource(): PeopleSource {
  const api: { people?: PeopleApi; chat?: ChatApi } | undefined = window.api
  appSource ??= api?.people ? clientPeopleSource(api.people, api.chat) : offPeopleSource
  return appSource
}

export const PeopleSourceContext = createContext<PeopleSource | null>(null)

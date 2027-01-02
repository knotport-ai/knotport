// Leads from an accepted invite to its chat, once the lists of the account that accepted it show that chat.
import { useAppStore } from '@/store'
import type { AccountId } from '../../../../shared/conversations/people'
import type { AcceptedInvite } from '../../../../shared/invites/invite-view'
import { getChatClientStore } from '../people/chat-client-store'
import type { PeopleSource } from '../people/people-source'

/** A chat the service just made reaches this window's lists well within this time. */
const CHAT_WAIT_MS = 5_000

/** Opens the chat, or returns null while this account's lists do not show it. */
type OpenChat = () => void

function findAcceptedChat(
  people: PeopleSource,
  accountId: AccountId,
  accepted: AcceptedInvite
): OpenChat | null {
  if (accepted.kind === 'group') {
    const { conversationId } = accepted
    const chat = getChatClientStore().getSnapshot()
    return chat.status === 'ready' &&
      chat.accountId === accountId &&
      chat.groups?.some((group) => group.id === conversationId)
      ? () => {
          const state = useAppStore.getState()
          state.setSidebarPage('groups')
          state.openGroupChat({ accountId, conversationId })
        }
      : null
  }
  const snapshot = people.getSnapshot()
  if (snapshot.kind !== 'ready' || snapshot.accountId !== accountId) {
    return null
  }
  // The chat the service named decides. Only without one does the contact lead to it.
  const contact = snapshot.contacts.find((entry) =>
    accepted.conversationId
      ? entry.conversation?.id === accepted.conversationId
      : entry.id === accepted.accountId
  )
  return contact
    ? () => {
        const state = useAppStore.getState()
        state.setSidebarPage('people')
        state.openContactChat({ accountId, personId: contact.id })
      }
    : null
}

/** False when the chat did not show up in time. Opens nothing once `wanted` says no. */
export async function openAcceptedInvite({
  people,
  accountId,
  accepted,
  wanted
}: {
  people: PeopleSource
  accountId: AccountId
  accepted: AcceptedInvite
  wanted: () => boolean
}): Promise<boolean> {
  const find = (): OpenChat | null => findAcceptedChat(people, accountId, accepted)
  const open =
    find() ??
    (await new Promise<OpenChat | null>((resolve) => {
      const settle = (found: OpenChat | null): void => {
        globalThis.clearTimeout(timer)
        stops.forEach((stop) => stop())
        resolve(found)
      }
      const look = (): void => {
        const found = find()
        if (found || !wanted()) {
          settle(found)
        }
      }
      const stops = [people.subscribe(look), getChatClientStore().subscribe(look)]
      const timer = globalThis.setTimeout(() => settle(find()), CHAT_WAIT_MS)
    }))
  if (open && wanted()) {
    open()
  }
  return open !== null
}

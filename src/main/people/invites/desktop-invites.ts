import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../chat/chat-service'
import type { WithSyncAuth } from '../people-account-ops'
import type { PeopleService } from '../people-service'
import type { InviteCloud } from './invite-cloud-routes'
import { InviteLinkService } from './invite-link-service'
import { activeSavedInvites } from './saved-invites-slot'

/** Invites for this desktop's account: an accepted one shows in People or Groups before it opens. */
export function desktopInvites(
  cloud: InviteCloud,
  withAuth: WithSyncAuth,
  services: () => { people: PeopleService; chat: ChatService | null }
): InviteLinkService {
  return new InviteLinkService({
    cloud,
    withAuth,
    saved: activeSavedInvites,
    account: () => services().people.currentAccount(),
    onConnected: async (person, conversationId) => {
      const { people, chat } = services()
      await Promise.all([
        conversationId && chat ? readDirectChat(chat, person, conversationId) : undefined,
        people.refresh()
      ])
    },
    onJoined: async (conversationId) => {
      const read = await services().chat?.groups.readCurrent({ conversationId })
      if (!read?.ok) {
        throw new Error('The joined group could not be read')
      }
    }
  })
}

async function readDirectChat(
  chat: ChatService,
  person: AccountId,
  conversationId: ConversationId
): Promise<void> {
  const known = await chat.open(person)
  // A chat stored here before can be another one than the service names now.
  const read =
    known.ok && known.value.id !== conversationId
      ? await chat.groups.readCurrent({ conversationId, peerAccountId: person })
      : known
  if (!read.ok) {
    throw new Error('The chat with the new contact could not be read')
  }
}

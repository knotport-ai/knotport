import type { ChatSnapshot } from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { readConversationModelPolicy } from '../bots/shared-groups/desktop-shared-group-bot-runner'
import type { P2pBotRuntimeHooks } from '../p2p/p2p-runtime'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'

/** Private Mode with a contact is the owner's People DM with them, sent another way: who may
 *  mention each bot, and the owner's local model pick for it, are read from that one 1:1 chat. */
export function privateModeDirectChatHooks(args: {
  accountId: string
  readChat: () => ChatSnapshot | null | undefined
  getRuntime: () => KnotportRuntimeService | null
}): Pick<
  P2pBotRuntimeHooks,
  'isPeerAllowedBot' | 'resolveDirectConversationId' | 'resolveModelPolicy'
> {
  const directChatWith = (peerEndpointId: P2pEndpointId) => {
    const chat = args.readChat()
    const peer = AccountIdSchema.safeParse(parseP2pEndpointId(peerEndpointId).entityId)
    if (chat?.status !== 'ready' || !peer.success) {
      return null
    }
    return chat.conversationsByPeer[peer.data] ?? null
  }
  return {
    isPeerAllowedBot: (peerEndpointId, botId) =>
      Boolean(
        directChatWith(peerEndpointId)?.botMembers?.some(
          (bm) =>
            bm.botId === botId &&
            bm.membershipState === 'active' &&
            bm.ownerAccountId === args.accountId &&
            bm.mentionableBy === 'members'
        )
      ),
    resolveDirectConversationId: (peerEndpointId) => directChatWith(peerEndpointId)?.id ?? null,
    // The same owner-only local store the People DM and group chats read; never synced.
    resolveModelPolicy: (botId, conversationId) =>
      readConversationModelPolicy(args.getRuntime(), botId, conversationId)
  }
}

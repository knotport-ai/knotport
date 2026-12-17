import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { BotIdSchema, type BotId, type ConversationId } from '../../shared/conversations/chat-view'
import type { AccountId } from '../../shared/conversations/people'
import { ChatRequestError, type ChatSyncClient } from '../people/chat/chat-sync-client'
import type { ConfirmedDesktopWindowAccess } from './desktop-window-authority'
import type { SyncAuth } from '../people/people-sync-client'

const GroupBots = lazyZodSchema(() =>
  z.object({ bot_members: z.array(z.object({ bot_id: BotIdSchema })).optional() })
)
export const membershipRequired = () =>
  new ChatRequestError(403, 'ATTACHED_CONVERSATION_ACCESS_REQUIRED', null, false, null)

/** Use the signed window route, never a cached directory refresh, to renew a DM target. */
export function attachedBotHostRecovery(
  isRegistered: (id: BotId) => boolean,
  requireBot: (id: BotId) => Promise<void>,
  assertCurrent: () => void
) {
  return (ids: readonly BotId[]) => {
    if (!ids.length || !ids.every(isRegistered)) {
      return undefined
    }
    return async () => {
      assertCurrent()
      for (const id of ids) {
        await requireBot(id)
      }
      assertCurrent()
      return ids.every(isRegistered)
    }
  }
}

export function attachedPeopleChat({
  cloud,
  accountId,
  assertCurrent,
  isRegistered,
  requireBot,
  onOwnTrigger
}: {
  cloud: ChatSyncClient
  accountId: AccountId
  assertCurrent: () => void
  isRegistered: (botId: BotId) => boolean
  requireBot: (botId: BotId) => Promise<void>
  onOwnTrigger: () => void
}) {
  const requireMember = async (auth: SyncAuth, id: ConversationId) => {
    const conversation = await cloud.getConversation(auth, id)
    assertCurrent()
    if (
      conversation.id !== id ||
      !conversation.members.some(
        (entry) => entry.account_id === accountId && entry.membership_state === 'active'
      )
    ) {
      throw membershipRequired()
    }
    return conversation
  }

  const client: ChatSyncClient = {
    ...cloud,
    async sendMessage(auth, args) {
      if (
        args.metadata?.owner_command_signature ||
        args.ownerCommandSignature ||
        args.targetBotId
      ) {
        throw membershipRequired()
      }
      const conversation = await requireMember(auth, args.conversationId)
      const ids = new Set(
        (args.mentions ?? []).flatMap((mention) => (mention.kind === 'bot' ? [mention.bot_id] : []))
      )
      if (args.senderBotId) {
        ids.add(args.senderBotId)
      }
      const humanDirect =
        conversation.kind === 'direct' && !args.senderBotId && (args.kind ?? 'text') === 'text'
      const own = new Set<BotId>()
      for (const botId of ids) {
        const member = conversation.bot_members?.find((entry) => entry.bot_id === botId)
        if (member && member.membership_state !== 'active') {
          throw membershipRequired()
        }
        if (isRegistered(botId)) {
          // Only the server may atomically invite the sender's own Bot on a first DM.
          if ((!member && !humanDirect) || (member && member.owner_account_id !== accountId)) {
            throw membershipRequired()
          }
          await requireBot(botId)
          own.add(botId)
        } else if (
          !member ||
          args.senderBotId ||
          member.owner_account_id === accountId ||
          member.mentionable_by !== 'members' ||
          member.access_scope !== 'participant_conversations'
        ) {
          throw membershipRequired()
        }
      }
      assertCurrent()
      if ([...own].some((id) => !isRegistered(id))) {
        throw membershipRequired()
      }
      const sent = await cloud.sendMessage(auth, args)
      assertCurrent()
      if (args.kind !== 'bot_reply' && [...ids].some(isRegistered)) {
        onOwnTrigger()
      }
      return sent
    },
    async createGroupConversation(auth, args) {
      await Promise.all((args.botMembers ?? []).map(({ bot_id }) => requireBot(bot_id)))
      return cloud.createGroupConversation(auth, args)
    },
    async createGroupConversationRaw(auth, args) {
      if ('bot_ids' in args || args.kind !== 'group' || args.origin !== 'native') {
        throw membershipRequired()
      }
      const parsed = GroupBots.parse(args)
      await Promise.all((parsed.bot_members ?? []).map(({ bot_id }) => requireBot(bot_id)))
      return cloud.createGroupConversationRaw(auth, args)
    },
    async inviteGroupBot(auth, args) {
      await requireMember(auth, args.conversationId)
      await requireBot(args.botId)
      return cloud.inviteGroupBot(auth, args)
    }
  }
  return { client, requireMember }
}

export function attachedPeopleFetch(
  assertCurrent: () => ConfirmedDesktopWindowAccess,
  stopped: AbortSignal,
  fetcher: typeof fetch
): typeof fetch {
  return async (input, init) => {
    const access = assertCurrent()
    const url = new URL(String(input))
    if (
      url.origin !== new URL(access.auth.baseUrl).origin ||
      new Headers(init?.headers).get('authorization') !== `Bearer ${access.auth.accessToken}`
    ) {
      throw new Error('The attached People window authorization is unavailable.')
    }
    const response = await fetcher(url, {
      ...init,
      redirect: 'error',
      signal: init?.signal ? AbortSignal.any([init.signal, stopped]) : stopped
    })
    assertCurrent()
    return response
  }
}

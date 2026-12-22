// The people and bots of one chat, as its delegations and discussions show them.
import type { GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import { groupBotAvatarSrc } from '../bots/BotGroupMosaic'
import type { ChainActor } from './delegation-item-chain-step'
import type { DelegationParticipantDisplay } from './InlineDelegationBlock'

export type ConversationPerson = { name: string; avatarUrl: string | null }

/** Someone who acted alone, or null for the discussion itself. */
export type ParticipantOf = (actor: ChainActor) => DelegationParticipantDisplay | null

export function participantResolver({
  personOf,
  botMembers,
  botName
}: {
  personOf: (accountId: string) => ConversationPerson
  botMembers: readonly GroupBotMemberView[]
  botName: (botId: string) => string
}): ParticipantOf {
  return (actor) => {
    if (actor.kind === 'pair') {
      return null
    }
    if (actor.kind === 'person') {
      return { kind: 'person', id: actor.accountId, ...personOf(actor.accountId) }
    }
    const member = botMembers.find(({ botId }) => botId === actor.botId)
    return {
      kind: 'bot',
      id: actor.botId,
      name: member?.displayName || botName(actor.botId),
      avatarUrl: member ? groupBotAvatarSrc(member) : null,
      avatarSeed: member?.avatarDescriptor.seed ?? actor.botId,
      ownerName: member ? personOf(member.ownerAccountId).name : null
    }
  }
}

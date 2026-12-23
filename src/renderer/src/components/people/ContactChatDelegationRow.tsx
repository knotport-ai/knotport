// Renders a delegation message inside a 1:1 People DM transcript using `InlineDelegationBlock`.
import { useTranslate } from '@/i18n/use-translate'
import type {
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { groupBotAvatarSrc } from '../bots/BotGroupMosaic'
import type { DelegationParticipantDisplay } from '../conversations/InlineDelegationBlock'
import { LiveInlineDelegationBlock } from '../conversations/LiveInlineDelegationBlock'
import { delegationItemNumbers } from '../conversations/delegation-item-numbers'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { DirectDiscussionCard } from './delegations/DirectDiscussionCard'
import type { ContactView } from './people-view-model'

/** The delegation a message opened, or undefined when it has not loaded and the row stays empty. */
export function directDelegationOf(
  message: MessageView,
  { byOriginMessageId, delegations }: ConversationDelegationsState
): DelegationView | undefined {
  const id = message.metadata?.delegation_id
  return (
    (message.serverId ? byOriginMessageId.get(message.serverId) : undefined) ??
    (typeof id === 'string' ? delegations.find((delegation) => delegation.id === id) : undefined)
  )
}

export function ContactChatDelegationRow({
  message,
  conversation,
  accountId,
  person,
  delegations
}: {
  message: MessageView
  conversation: DirectConversationView | null
  accountId: AccountId
  person: ContactView
  delegations: ConversationDelegationsState
}): React.JSX.Element | null {
  const t = useTranslate()
  if (message.kind !== 'delegation') {
    return null
  }
  const delegation = directDelegationOf(message, delegations)
  if (!delegation) {
    return null
  }

  const resolve = (
    kind: 'person' | 'bot',
    acctId: AccountId,
    botId: string | null
  ): DelegationParticipantDisplay => {
    if (kind === 'bot' && botId) {
      const member = conversation?.botMembers?.find((b) => b.botId === botId)
      return {
        kind: 'bot',
        id: botId,
        name: member?.displayName ?? botId,
        avatarUrl:
          member?.avatarDescriptor.source === 'uploaded' ? groupBotAvatarSrc(member) : null,
        avatarSeed: member?.avatarDescriptor.seed ?? botId,
        ownerName: acctId === accountId ? null : person.name
      }
    }
    if (acctId === person.id) {
      return {
        kind: 'person',
        id: person.id,
        name: person.name,
        avatarUrl: person.face.kind === 'picture' ? person.face.src : null
      }
    }
    return { kind: 'person', id: acctId, name: t('people.chat.you', 'You') }
  }

  if (delegation.discussion && delegation.fromBotId && delegation.toBotId) {
    return (
      <div data-group-rail-anchor={message.clientId}>
        <DirectDiscussionCard
          delegation={delegation}
          number={delegationItemNumbers(delegations.delegations).get(delegation.id) ?? 0}
          conversation={conversation}
          accountId={accountId}
          person={person}
          botDisplay={(botId, ownerAccountId) => resolve('bot', ownerAccountId, botId)}
        />
      </div>
    )
  }

  return (
    <div data-group-rail-anchor={message.clientId} className="py-1.5">
      <LiveInlineDelegationBlock
        delegation={delegation}
        conversationKind="direct"
        viewerAccountId={accountId}
        sender={resolve(delegation.fromKind, delegation.fromAccountId, delegation.fromBotId)}
        receiver={resolve(delegation.toKind, delegation.toAccountId, delegation.toBotId)}
        passedFromBotName={
          delegation.passedFromBotId
            ? (conversation?.botMembers?.find((b) => b.botId === delegation.passedFromBotId)
                ?.displayName ?? delegation.passedFromBotId)
            : null
        }
        busy={delegations.busyId === delegation.id}
        actions={delegations.actions}
      />
    </div>
  )
}

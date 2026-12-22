// Renders a delegation message inside a 1:1 People DM transcript using `InlineDelegationBlock`.
import { useTranslate } from '@/i18n/use-translate'
import type {
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { groupBotAvatarSrc } from '../bots/BotGroupMosaic'
import {
  InlineDelegationBlock,
  type DelegationParticipantDisplay
} from '../conversations/InlineDelegationBlock'
import { delegationItemNumbers } from '../conversations/delegation-item-numbers'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { DirectDiscussionCard } from './delegations/DirectDiscussionCard'
import type { ContactView } from './people-view-model'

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
  const delegationIdFromMeta =
    typeof message.metadata?.delegation_id === 'string' ? message.metadata.delegation_id : null
  const delegation =
    (message.serverId ? delegations.byOriginMessageId.get(message.serverId) : undefined) ??
    (delegationIdFromMeta
      ? delegations.delegations.find((d) => d.id === delegationIdFromMeta)
      : undefined)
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
      <DirectDiscussionCard
        delegation={delegation}
        number={delegationItemNumbers(delegations.delegations).get(delegation.id) ?? 0}
        conversation={conversation}
        accountId={accountId}
        person={person}
        botDisplay={(botId, ownerAccountId) => resolve('bot', ownerAccountId, botId)}
      />
    )
  }

  return (
    <div className="py-1.5">
      <InlineDelegationBlock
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

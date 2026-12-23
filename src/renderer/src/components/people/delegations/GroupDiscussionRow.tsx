// The discussion card in a group's transcript, in place of the message that opened it.
import type { Bot } from '../../../../../shared/bot-types'
import type {
  GroupConversationView,
  MessageView
} from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import { useTranslate } from '@/i18n/use-translate'
import { groupBotAvatarSrc } from '../../bots/BotGroupMosaic'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { ConversationDiscussionCard } from './ConversationDiscussionCard'

export function GroupDiscussionRow({
  message,
  delegation,
  number,
  group,
  accountId,
  localBots
}: {
  message: MessageView
  delegation: DelegationView
  number: number
  group: GroupConversationView
  accountId: AccountId
  localBots: readonly Bot[]
}): React.JSX.Element {
  const t = useTranslate()
  const viewerRole = group.members.find((member) => member.accountId === accountId)?.role
  const personName = (id: AccountId): string =>
    group.members.find((member) => member.accountId === id)?.displayName ||
    t('people.discussion.unknownPerson', 'Someone')
  const botDisplay = (botId: string, ownerAccountId: AccountId): DelegationParticipantDisplay => {
    const member = group.botMembers.find((bot) => bot.botId === botId)
    return {
      kind: 'bot',
      id: botId,
      name:
        member?.displayName ??
        localBots.find((bot) => bot.id === botId)?.name ??
        t('people.discussion.unknownBot', 'Bot'),
      avatarUrl: member ? groupBotAvatarSrc(member) : null,
      avatarSeed: member?.avatarDescriptor.seed ?? botId,
      ownerName: personName(ownerAccountId)
    }
  }
  return (
    <div data-contact-message={message.clientId} data-group-rail-anchor={message.clientId}>
      <ConversationDiscussionCard
        delegation={delegation}
        number={number}
        kind="group"
        viewerAccountId={accountId}
        viewerIsGroupAdmin={viewerRole === 'owner' || viewerRole === 'admin'}
        personName={personName}
        botDisplay={botDisplay}
      />
    </div>
  )
}

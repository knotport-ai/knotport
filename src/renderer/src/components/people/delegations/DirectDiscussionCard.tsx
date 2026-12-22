// The discussion card in a one-to-one chat.
import { useTranslate } from '@/i18n/use-translate'
import type { DirectConversationView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import type { ContactView } from '../people-view-model'
import { usePeople } from '../use-people'
import { ConversationDiscussionCard } from './ConversationDiscussionCard'

export function DirectDiscussionCard({
  delegation,
  number,
  accountId,
  person,
  conversation,
  botDisplay
}: {
  delegation: DelegationView
  number: number
  accountId: AccountId
  person: ContactView
  conversation: DirectConversationView | null
  botDisplay: (botId: string, ownerAccountId: AccountId) => DelegationParticipantDisplay
}): React.JSX.Element {
  const t = useTranslate()
  // Ending a discussion writes the viewer's own name for the other person to read.
  const { snapshot } = usePeople()
  const viewerName = snapshot.kind === 'ready' ? snapshot.myName : undefined
  return (
    <ConversationDiscussionCard
      key={conversation?.id}
      delegation={delegation}
      number={number}
      kind="direct"
      viewerAccountId={accountId}
      personName={(id) =>
        id === person.id
          ? person.name
          : (viewerName ?? t('people.discussion.unknownPerson', 'Someone'))
      }
      botDisplay={botDisplay}
    />
  )
}

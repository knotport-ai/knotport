// The timeline of a 1:1 chat: the two people, and any bots they brought.
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type {
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { captionlessAttachmentText } from '../conversations/attachment-preview-text'
import { conversationTimelineItems } from '../conversations/timeline/conversation-timeline-items'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import type { TimelineItem } from '../native-chat/viewport/timeline/timeline-item'
import { directDelegationOf } from './ContactChatDelegationRow'
import { isDirectSystemNotice } from './ContactChatSystemNotice'
import type { ContactView } from './people-view-model'
import { usePeople } from './use-people'

const NO_BOT_MEMBERS: NonNullable<DirectConversationView['botMembers']> = []

export function useContactChatTimelineItems({
  messages,
  conversation,
  ownBots,
  accountId,
  person,
  delegations
}: {
  messages: readonly MessageView[]
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  delegations: ConversationDelegationsState
}): readonly TimelineItem[] {
  const t = useTranslate()
  const { snapshot } = usePeople()
  const myName = (snapshot.kind === 'ready' && snapshot.myName) || t('people.chat.you', 'You')
  const botMembers = conversation?.botMembers ?? NO_BOT_MEMBERS
  return useMemo(() => {
    // A delegation shows only in its own message's row, so one without a loaded row has nowhere to jump.
    const shownDelegations: DelegationView[] = []
    const shownMessages = messages.filter((message) => {
      if (isDirectSystemNotice(message)) {
        return false
      }
      if (message.kind !== 'delegation') {
        return true
      }
      const delegation = directDelegationOf(message, delegations)
      if (delegation) {
        shownDelegations.push(delegation)
      }
      return delegation !== undefined
    })
    return conversationTimelineItems({
      roster: {
        members: [
          { accountId, displayName: myName },
          { accountId: person.id, displayName: person.name }
        ],
        botMembers
      },
      accountId,
      messages: shownMessages,
      delegations: shownDelegations,
      delegationsAreCards: true,
      localBots: ownBots,
      attachmentText: (message) => captionlessAttachmentText(message, t)
    })
  }, [accountId, botMembers, delegations, messages, myName, ownBots, person.id, person.name, t])
}

// The message rail of a 1:1 chat: the group rail, fed with the two people and any bots they brought.
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type {
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  extractUnifiedGroupRailItems,
  type GroupMessageRailItem,
  type RailRoster
} from '../bots/rail/group-message-rail-items'
import type { VirtualizedGroupRailAdapter } from '../bots/rail/group-message-rail-virtual'
import {
  useGroupMessageRail,
  type GroupMessageRailState
} from '../bots/rail/use-group-message-rail'
import { captionlessAttachmentText } from '../conversations/attachment-preview-text'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { directDelegationOf } from './ContactChatDelegationRow'
import { isDirectSystemNotice } from './ContactChatSystemNotice'
import { delegationRowStatus } from './delegations/discussion-status'
import type { ContactView } from './people-view-model'
import { usePeople } from './use-people'

export function useContactChatMessageRail({
  scrollRef,
  messages,
  conversation,
  ownBots,
  accountId,
  person,
  delegations,
  onBeforeScroll,
  virtualizedRail
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  messages: readonly MessageView[]
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  delegations: ConversationDelegationsState
  onBeforeScroll: () => void
  virtualizedRail: VirtualizedGroupRailAdapter | null
}): GroupMessageRailState {
  const t = useTranslate()
  const { snapshot } = usePeople()
  const myName = (snapshot.kind === 'ready' && snapshot.myName) || t('people.chat.you', 'You')
  const items = useMemo<GroupMessageRailItem[]>(() => {
    const roster: RailRoster = {
      members: [
        { accountId, displayName: myName, avatarUrl: null },
        { accountId: person.id, displayName: person.name, avatarUrl: null }
      ],
      botMembers: conversation?.botMembers ?? []
    }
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
    return extractUnifiedGroupRailItems({
      group: roster,
      accountId,
      messages: shownMessages,
      delegations: shownDelegations,
      localBots: ownBots,
      attachmentText: (message) => captionlessAttachmentText(message, t),
      discussionStatus: (delegation) =>
        delegationRowStatus(
          delegation,
          accountId,
          {
            bot: (id) => roster.botMembers.find((bot) => bot.botId === id)?.displayName ?? '',
            person: (id) =>
              roster.members.find((member) => member.accountId === id)?.displayName ?? ''
          },
          t
        )
    })
  }, [
    accountId,
    conversation?.botMembers,
    delegations,
    messages,
    myName,
    ownBots,
    person.id,
    person.name,
    t
  ])
  return useGroupMessageRail({ scrollRef, items, onBeforeScroll, virtualizedRail })
}

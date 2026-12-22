// A chat's delegations as items of its Home panel: their numbers, who takes part, and the open one.
import { useCallback, useMemo, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ConversationId, GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { isMentionableGroupBot } from '../bots/unified-group-mentions'
import { delegationItemNumbers } from './delegation-item-numbers'
import { discussionSpeaksForItem } from './delegation-panel-fusion'
import {
  participantResolver,
  type ConversationPerson,
  type ParticipantOf
} from './delegation-participants'
import type { DelegationItemPaneProps } from './DelegationItemPane'
import type { DelegationItemList } from './DelegationItemRow'
import { useDelegationItemWalk } from './use-delegation-item-walk'
import { useConversationDelegations } from './use-conversation-delegations'

const NO_BOTS: readonly GroupBotMemberView[] = []

export function useConversationDelegationItems({
  scopeKind,
  conversationId,
  accountId,
  personOf,
  botMembers = NO_BOTS,
  botName,
  now
}: {
  scopeKind: 'people' | 'group'
  conversationId?: ConversationId
  accountId: AccountId
  personOf: (accountId: string) => ConversationPerson
  botMembers?: readonly GroupBotMemberView[]
  botName: (botId: string) => string
  now: number
}) {
  const { delegations, busyId, actions } = useConversationDelegations(conversationId)
  const [returnId, setReturnId] = useState<string | null>(null)
  const numbers = useMemo(() => delegationItemNumbers(delegations), [delegations])
  const byId = useMemo(
    () => new Map<string, DelegationView>(delegations.map((entry) => [entry.id, entry])),
    [delegations]
  )
  const spokenFor = useCallback(
    (item: BotItem): boolean => discussionSpeaksForItem(item, byId, accountId),
    [accountId, byId]
  )
  const participantOf: ParticipantOf = participantResolver({ personOf, botMembers, botName })
  const canMention = (botId: string): boolean => {
    const member = botMembers.find((entry) => entry.botId === botId)
    return member !== undefined && isMentionableGroupBot(member, accountId)
  }
  const walk = useDelegationItemWalk(byId)
  const onOpen: DelegationItemList['onOpen'] = useLatestHandler(
    ({ id }, section: readonly DelegationView[]) =>
      walk.openFrom(
        id,
        section.map((entry) => entry.id)
      )
  )
  const opened = walk.uid === null ? undefined : byId.get(walk.uid)
  const list: DelegationItemList = { numbers, participantOf, onOpen, focusId: returnId, now }
  const pane: DelegationItemPaneProps | null = opened
    ? {
        delegation: opened,
        number: numbers.get(opened.id) ?? 0,
        viewerAccountId: accountId,
        kind: scopeKind === 'group' ? 'group' : 'direct',
        participantOf,
        canMention,
        walk,
        busy: busyId === opened.id,
        actions,
        onBack: () => {
          setReturnId(opened.id)
          walk.close()
        }
      }
    : null
  return {
    delegations,
    ids: useMemo(() => new Set(byId.keys()), [byId]),
    spokenFor,
    busyId,
    actions,
    list,
    pane
  }
}

// A chat's delegations as items of its Home panel: their numbers, who takes part, and the open one.
import { useCallback, useMemo, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ConversationId, GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { delegationItemNumbers } from './delegation-item-numbers'
import { discussionSpeaksForItem } from './delegation-panel-fusion'
import {
  participantResolver,
  type ConversationPerson,
  type ParticipantOf
} from './delegation-participants'
import type { DelegationItemPaneProps } from './DelegationItemPane'
import type { DelegationItemList } from './DelegationItemRow'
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
  const [openId, setOpenId] = useState<string | null>(null)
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
  const onOpen = useLatestHandler((delegation: DelegationView): void => setOpenId(delegation.id))
  const opened = openId === null ? undefined : byId.get(openId)
  const list: DelegationItemList = { numbers, participantOf, onOpen, focusId: returnId, now }
  const pane: DelegationItemPaneProps | null = opened
    ? {
        delegation: opened,
        number: numbers.get(opened.id) ?? 0,
        viewerAccountId: accountId,
        kind: scopeKind === 'group' ? 'group' : 'direct',
        participantOf,
        busy: busyId === opened.id,
        actions,
        onBack: () => {
          setReturnId(opened.id)
          setOpenId(null)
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

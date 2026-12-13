// Right-sidebar Home panel helper hook & section for live owner-local shared Bot approvals.
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import type {
  SharedBotApprovalRespondInput,
  SharedBotApprovalRespondResult,
  SharedBotPendingApproval
} from '../../../../shared/bots/shared-bot-pending-approvals'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import { formatPersonPeerEndpointId } from '../people/private-mode/private-mode-types'
import { SharedBotApprovalCard } from '../people/SharedBotApprovalCard'
import { useSharedBotPendingApprovals } from '../people/use-shared-bot-pending-approvals'

export function summarizeConversationAssociatedTabs(
  tabs: readonly ConversationAssociatedTab[],
  statuses: ReadonlyMap<string, string>,
  filterBotIds: readonly string[] | null,
  needsYouOnly: boolean
): { visibleTabs: ConversationAssociatedTab[]; needsYouCount: number } {
  const statusOf = (tab: ConversationAssociatedTab) =>
    statuses.get(tab.id) ?? (tab.kind === 'agent-chat' ? 'waiting' : 'idle')
  let needsYouCount = 0
  const visibleTabs: ConversationAssociatedTab[] = []
  for (const tab of tabs) {
    const status = statusOf(tab)
    if (status === 'needs_you') {
      needsYouCount += 1
    }
    if (filterBotIds && (!tab.botId || !filterBotIds.includes(tab.botId))) {
      continue
    }
    if (needsYouOnly && status !== 'needs_you') {
      continue
    }
    visibleTabs.push(tab)
  }
  return { visibleTabs, needsYouCount }
}

export function useConversationHomeApprovals(args: {
  scopeKind: 'people' | 'group'
  scopeId: string
  conversationId?: ConversationId
  filterBotIds: readonly string[] | null
  projectedNeedsYouItems: readonly BotItem[]
}): {
  visibleApprovals: readonly SharedBotPendingApproval[]
  additionalNeedsYou: number
  respond: (input: SharedBotApprovalRespondInput) => Promise<SharedBotApprovalRespondResult>
} {
  const { scopeKind, scopeId, conversationId, filterBotIds, projectedNeedsYouItems } = args
  const approvalConversationIds = useMemo(
    () =>
      scopeKind === 'people'
        ? [conversationId, formatPersonPeerEndpointId(scopeId)]
        : [conversationId],
    [conversationId, scopeId, scopeKind]
  )
  const { approvals, respond } = useSharedBotPendingApprovals(approvalConversationIds)
  const visibleApprovals = useMemo(
    () =>
      filterBotIds ? approvals.filter((entry) => filterBotIds.includes(entry.botId)) : approvals,
    [approvals, filterBotIds]
  )
  const additionalNeedsYou = useMemo(() => {
    if (approvals.length === 0) {
      return 0
    }
    const projectedItemUids = new Set(projectedNeedsYouItems.map((item) => item.uid))
    const projectedChatIds = projectedNeedsYouItems
      .map((item) => item.madeBy?.chatId ?? item.chat?.id)
      .filter((chatId): chatId is string => Boolean(chatId))
    return approvals.filter(
      (entry) =>
        !(entry.itemUid && projectedItemUids.has(entry.itemUid)) &&
        !projectedChatIds.some(
          (chatId) =>
            entry.sessionId === chatId || entry.sessionId.startsWith(`${chatId}-confined-`)
        )
    ).length
  }, [approvals, projectedNeedsYouItems])

  return { visibleApprovals, additionalNeedsYou, respond }
}

export function ConversationHomeApprovalsSection({
  approvals,
  hasProjectedNeedsYouItems,
  candidateBots,
  allBots,
  onRespond
}: {
  approvals: readonly SharedBotPendingApproval[]
  hasProjectedNeedsYouItems: boolean
  candidateBots: readonly Bot[]
  allBots: readonly Bot[]
  onRespond: (input: SharedBotApprovalRespondInput) => Promise<SharedBotApprovalRespondResult>
}): React.JSX.Element | null {
  const t = useTranslate()
  if (approvals.length === 0) {
    return null
  }
  return (
    <section className="flex flex-col gap-1.5" data-conversation-home-approvals="">
      <BotPanelSectionHeader
        title={
          hasProjectedNeedsYouItems
            ? t('people.chat.botApproval.sectionTitle', 'Needs approval')
            : t('bots.items.group.needsYou', 'Needs you')
        }
      />
      {approvals.map((approval) => (
        <SharedBotApprovalCard
          key={`${approval.sessionId}:${approval.promptId}`}
          approval={approval}
          bot={
            candidateBots.find((candidate) => candidate.id === approval.botId) ??
            allBots.find((candidate) => candidate.id === approval.botId) ??
            null
          }
          compact
          onRespond={onRespond}
        />
      ))}
    </section>
  )
}

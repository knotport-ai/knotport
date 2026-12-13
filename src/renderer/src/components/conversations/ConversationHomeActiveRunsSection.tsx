// Live actively-working Bot runs section for the right-sidebar Home panel.
// Uses the canonical `isAgentRunActivelyWorking` helper so offline and queued runs never spin.
import type React from 'react'
import { useMemo, useSyncExternalStore } from 'react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { isAgentRunActivelyWorking } from '../../../../shared/conversations/agent-run-state'
import type {
  ActiveAgentRunView,
  ConversationId,
  GroupBotMemberView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import { getChatClientStore } from '../people/chat-client-store'
import { useChatAgentRuns } from '../people/use-chat-agent-runs'
import { resolveConversationBotMembers } from './conversation-sidebar-tree-model'

export function resolveConversationHomeCandidateBots(
  memberBots: readonly Bot[],
  associatedTabs: readonly ConversationAssociatedTab[],
  allBots: readonly Bot[]
): Bot[] {
  const byId = new Map<string, Bot>()
  for (const bot of memberBots) {
    byId.set(bot.id, bot)
  }
  for (const tab of associatedTabs) {
    if (!tab.botId || byId.has(tab.botId)) {
      continue
    }
    const matched = allBots.find(
      (candidate) =>
        candidate.id === tab.botId && (!tab.botHostId || candidate.hostId === tab.botHostId)
    )
    if (matched) {
      byId.set(matched.id, matched)
    }
  }
  return [...byId.values()]
}

export function useProjectionBots(
  bots: readonly Bot[],
  members: readonly GroupBotMemberView[] | undefined,
  accountId: AccountId,
  conversationId: ConversationId | undefined
) {
  return useMemo(() => {
    if (!conversationId) {
      return []
    }
    return bots
      .filter(
        (bot) =>
          bot.hostId === 'local' &&
          members?.some(
            (member) =>
              member.botId === bot.id &&
              member.ownerAccountId === accountId &&
              member.membershipState === 'active'
          )
      )
      .map((bot) => ({ ...bot, itemsPeopleScope: { accountId, conversationId } }))
  }, [accountId, bots, conversationId, members])
}

export function useConversationHomeActiveWorkingRuns(args: {
  scopeKind: 'people' | 'group'
  scopeId: string
  accountId: AccountId
  conversationId?: ConversationId
  botMembers?: readonly GroupBotMemberView[]
  filterBotIds: readonly string[] | null
  needsYouOnly: boolean
  workingBotItems: readonly BotItem[]
  workingDelegations: readonly DelegationView[]
}): ActiveAgentRunView[] {
  const {
    scopeKind,
    scopeId,
    accountId,
    conversationId,
    botMembers,
    filterBotIds,
    needsYouOnly,
    workingBotItems,
    workingDelegations
  } = args
  const chatStore = getChatClientStore()
  const chatSnapshot = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const resolvedBotMembers = useMemo(
    () =>
      resolveConversationBotMembers({
        explicitBotMembers: botMembers,
        chatSnapshot,
        kind: scopeKind,
        accountId,
        scopeId,
        conversationId
      }),
    [accountId, botMembers, chatSnapshot, conversationId, scopeId, scopeKind]
  )
  const rawActiveRuns = useChatAgentRuns(conversationId)
  return useMemo(
    () =>
      selectConversationHomeActiveWorkingRuns({
        conversationId,
        rawActiveRuns,
        botMembers: resolvedBotMembers,
        filterBotIds,
        needsYouOnly,
        workingBotItems,
        workingDelegations
      }),
    [
      conversationId,
      filterBotIds,
      needsYouOnly,
      rawActiveRuns,
      resolvedBotMembers,
      workingBotItems,
      workingDelegations
    ]
  )
}

export function selectConversationHomeActiveWorkingRuns(args: {
  conversationId?: ConversationId
  rawActiveRuns: readonly ActiveAgentRunView[]
  botMembers?: readonly GroupBotMemberView[]
  filterBotIds: readonly string[] | null
  needsYouOnly: boolean
  workingBotItems: readonly BotItem[]
  workingDelegations: readonly DelegationView[]
}): ActiveAgentRunView[] {
  const {
    conversationId,
    rawActiveRuns,
    botMembers,
    filterBotIds,
    needsYouOnly,
    workingBotItems,
    workingDelegations
  } = args
  if (!conversationId || needsYouOnly) {
    return []
  }
  const alreadyWorkingBotIds = new Set<string>()
  for (const item of workingBotItems) {
    alreadyWorkingBotIds.add(item.owner.botId)
  }
  for (const delegation of workingDelegations) {
    if (delegation.toKind === 'bot' && delegation.toBotId) {
      alreadyWorkingBotIds.add(delegation.toBotId)
    }
  }
  return rawActiveRuns.filter((run) => {
    if (run.conversationId !== conversationId) {
      return false
    }
    if (filterBotIds && !filterBotIds.includes(run.botId)) {
      return false
    }
    if (alreadyWorkingBotIds.has(run.botId)) {
      return false
    }
    return isAgentRunActivelyWorking(run, botMembers)
  })
}

export function ConversationHomeActiveRunsSection({
  runs,
  resolveBotName
}: {
  runs: readonly ActiveAgentRunView[]
  resolveBotName: (botId: string) => string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (runs.length === 0) {
    return null
  }
  return (
    <section className="flex flex-col gap-0.5" data-conversation-home-active-runs="">
      <BotPanelSectionHeader title={t('bots.items.status.working', 'In progress')} />
      <div className="flex flex-col">
        {runs.map((run) => {
          const botName = resolveBotName(run.botId)
          const label = run.stepLabel?.trim() || t('bots.items.status.working', 'In progress')
          return (
            <div
              key={run.runId}
              data-conversation-home-active-run={run.runId}
              data-live-generating="true"
              data-single-line-row=""
              title={`${botName} · ${label}`}
              className="flex min-w-0 items-center gap-2 rounded-sm px-2 py-1"
            >
              <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                <AgentWorkingSpinner className="size-2.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-foreground">
                {botName}
              </span>
              <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
                {label}
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

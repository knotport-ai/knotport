// Live actively-working Bot runs section for the right-sidebar Home panel.
// Uses the canonical `isAgentRunActivelyWorking` helper so offline and queued runs never spin.
import type React from 'react'
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useLatestHandler } from '@/lib/use-latest-handler'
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
import { StopAgentRunButton } from '../people/StopAgentRunButton'
import { useChatAgentRuns } from '../people/use-chat-agent-runs'
import { UNDER_STOP_CLASS } from '../people/use-stop-agent-run'
import { selectVisibleAgentRuns } from './conversation-agent-runs'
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
  /** All of the conversation's, also those a bot's item stands for. */
  delegations: readonly DelegationView[]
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
    delegations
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
        delegations
      }),
    [
      conversationId,
      filterBotIds,
      needsYouOnly,
      rawActiveRuns,
      resolvedBotMembers,
      workingBotItems,
      delegations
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
  /** All of the conversation's, also those a bot's item stands for. */
  delegations: readonly DelegationView[]
}): ActiveAgentRunView[] {
  const {
    conversationId,
    rawActiveRuns,
    botMembers,
    filterBotIds,
    needsYouOnly,
    workingBotItems,
    delegations
  } = args
  if (!conversationId || needsYouOnly) {
    return []
  }
  const alreadyWorkingBotIds = new Set<string>()
  for (const item of workingBotItems) {
    alreadyWorkingBotIds.add(item.owner.botId)
  }
  return selectVisibleAgentRuns({
    runs: rawActiveRuns.filter((run) => run.conversationId === conversationId),
    delegations,
    botMembers
  }).filter((run) => {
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
  resolveBotName,
  aboveWorkingItems = false,
  revealedBotId = null,
  onRevealed
}: {
  runs: readonly ActiveAgentRunView[]
  resolveBotName: (botId: string) => string
  /** The panel lists tasks in progress too: these runs are the replies, not more of those tasks. */
  aboveWorkingItems?: boolean
  /** The bot whose row to bring forward, once. */
  revealedBotId?: string | null
  onRevealed?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const revealedRow = useRef<HTMLDivElement | null>(null)
  const settle = useLatestHandler(() => onRevealed?.())
  useLayoutEffect(() => {
    if (revealedBotId !== null) {
      revealedRow.current?.scrollIntoView?.({ block: 'nearest' })
      revealedRow.current?.focus({ preventScroll: true })
      settle()
    }
  }, [revealedBotId, settle])
  if (runs.length === 0) {
    return null
  }
  return (
    <section className="flex flex-col gap-0.5" data-conversation-home-active-runs="">
      <BotPanelSectionHeader
        title={
          aboveWorkingItems
            ? t('bots.row.replying', 'Replying')
            : t('bots.items.status.working', 'In progress')
        }
      />
      <div className="flex flex-col">
        {runs.map((run) => {
          const botName = resolveBotName(run.botId)
          const label = run.stepLabel?.trim() || t('bots.items.status.working', 'In progress')
          return (
            <div
              key={run.runId}
              ref={run.botId === revealedBotId ? revealedRow : undefined}
              tabIndex={-1}
              data-conversation-home-active-run={run.runId}
              data-live-generating="true"
              data-single-line-row=""
              title={`${botName} · ${label}`}
              className="group/agent-run relative flex min-w-0 items-center gap-2 rounded-sm px-2 py-1 outline-none focus:bg-accent"
            >
              <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                <AgentWorkingSpinner className="size-2.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-foreground">
                {botName}
              </span>
              <span
                className={cn(
                  'max-w-[45%] shrink-0 truncate text-xs text-muted-foreground',
                  UNDER_STOP_CLASS
                )}
              >
                {label}
              </span>
              <StopAgentRunButton run={run} botName={botName} className="absolute right-1" />
            </div>
          )
        })}
      </div>
    </section>
  )
}

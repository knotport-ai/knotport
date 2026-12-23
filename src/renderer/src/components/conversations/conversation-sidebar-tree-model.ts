// Pure model builders and Bot member resolution shared between the left conversation sidebar tree
// and right-sidebar Home panel.
import type {
  ConversationAssociatedTab,
  ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import type {
  ActiveAgentRunView,
  ChatSnapshot,
  ConversationId,
  GroupBotMemberView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  liveDelegationIds,
  markLiveDelegations,
  selectVisibleAgentRuns
} from './conversation-agent-runs'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { delegationPanelBucket } from './delegation-panel-fusion'
import type { ConversationTabLiveStatus } from './use-conversation-tab-statuses'

export type ConversationSidebarItemStatus = ConversationTabLiveStatus

export type ConversationSidebarChildItem =
  | {
      kind: 'thread'
      id: string
      title: string
      status: 'idle'
      thread: ConversationThread
      active: boolean
    }
  | {
      kind: 'associated-tab'
      id: string
      title: string
      status: ConversationSidebarItemStatus
      tab: ConversationAssociatedTab
      active: boolean
    }
  | {
      kind: 'agent-run'
      id: string
      /** Null where the bot is not a member known here. */
      botName: string | null
      stepLabel: string | null
      /** The words of the message it answers. */
      task: string | null
      status: 'working' | 'waiting'
      run: ActiveAgentRunView
    }
  | {
      kind: 'delegation'
      id: string
      title: string
      status: 'needs_you' | 'working' | 'waiting' | 'done'
      delegation: DelegationView
    }

export type ConversationSidebarStatusCounts = {
  needsYou: number
  working: number
  waiting: number
  done: number
  failed: number
  total: number
}

export type ConversationSidebarTreeState = {
  originKey: string
  hasChildren: boolean
  expanded: boolean
  hasActiveVisibleChild: boolean
  toggleExpanded: () => void
  counts: ConversationSidebarStatusCounts
  items: readonly ConversationSidebarChildItem[]
}

export function resolveConversationBotMembers(args: {
  explicitBotMembers?: readonly GroupBotMemberView[]
  chatSnapshot: ChatSnapshot
  kind: 'people' | 'group'
  accountId: AccountId
  scopeId: string
  conversationId: ConversationId | null | undefined
}): readonly GroupBotMemberView[] | undefined {
  if (args.explicitBotMembers) {
    return args.explicitBotMembers
  }
  if (args.chatSnapshot.status !== 'ready' || args.chatSnapshot.accountId !== args.accountId) {
    return undefined
  }
  if (args.kind === 'group') {
    const targetId = args.conversationId ?? args.scopeId
    return args.chatSnapshot.groups?.find((g) => g.id === targetId)?.botMembers
  }
  return args.chatSnapshot.conversationsByPeer[args.scopeId as AccountId]?.botMembers
}

/** What the bot was asked, without the mention of the bot the row already names. */
function runTask(
  { triggerMessageId }: ActiveAgentRunView,
  botName: string | null,
  messages: readonly MessageView[]
): string | null {
  const trigger = triggerMessageId
    ? messages.find(({ serverId }) => serverId === triggerMessageId)
    : undefined
  if (!trigger || trigger.deletedAt) {
    return null
  }
  const body = botName ? trigger.body.replaceAll(`@${botName}`, ' ') : trigger.body
  return formatPlainTextPreview(body).trim() || null
}

const STATUS_ORDER: Record<ConversationSidebarItemStatus, number> = {
  needs_you: 0,
  working: 1,
  failed: 2,
  waiting: 3,
  done: 4,
  idle: 5
}

export function buildConversationSidebarItems(args: {
  origin: ConversationOrigin
  threads: readonly ConversationThread[]
  associatedTabs: readonly ConversationAssociatedTab[]
  activeRuns: readonly ActiveAgentRunView[]
  delegations: readonly DelegationView[]
  botMembers?: readonly GroupBotMemberView[]
  /** Where the messages the runs answer are looked up. */
  messages?: readonly MessageView[]
  tabStatuses: ReadonlyMap<string, ConversationTabLiveStatus>
  isConversationActive: boolean
  activeAssociatedTabId: string | null
  activeThreadId: string | null
}): ConversationSidebarChildItem[] {
  const {
    origin,
    threads,
    associatedTabs,
    activeRuns,
    delegations,
    botMembers,
    messages = [],
    tabStatuses,
    isConversationActive,
    activeAssociatedTabId,
    activeThreadId
  } = args
  const list: ConversationSidebarChildItem[] = []

  for (const thread of threads) {
    list.push({
      kind: 'thread',
      id: `thread:${thread.id}`,
      title: thread.title,
      status: 'idle',
      thread,
      active: isConversationActive && activeAssociatedTabId === null && activeThreadId === thread.id
    })
  }

  for (const tab of associatedTabs) {
    const status = tabStatuses.get(tab.id) ?? (tab.kind === 'agent-chat' ? 'waiting' : 'idle')
    list.push({
      kind: 'associated-tab',
      id: `tab:${tab.id}`,
      title: tab.title,
      status,
      tab,
      active: isConversationActive && activeAssociatedTabId === tab.id
    })
  }

  for (const run of selectVisibleAgentRuns({ runs: activeRuns, delegations, botMembers })) {
    const botName = botMembers?.find(({ botId }) => botId === run.botId)?.displayName.trim() || null
    list.push({
      kind: 'agent-run',
      id: `run:${run.runId}`,
      botName,
      stepLabel: run.stepLabel?.trim() || null,
      task: runTask(run, botName, messages),
      status: run.state === 'queued' ? 'waiting' : 'working',
      run
    })
  }

  const liveIds = liveDelegationIds(activeRuns, delegations, botMembers)
  for (const delegation of markLiveDelegations(delegations, liveIds)) {
    list.push({
      kind: 'delegation',
      id: `delegation:${delegation.id}`,
      title: delegation.subject,
      status: delegationPanelBucket(delegation, origin.accountId),
      delegation
    })
  }

  return list.sort((a, b) => {
    const diff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
    if (diff !== 0) {
      return diff
    }
    if (a.kind === 'thread' && b.kind !== 'thread') {
      return -1
    }
    if (a.kind !== 'thread' && b.kind === 'thread') {
      return 1
    }
    return 0
  })
}

export function countConversationSidebarStatuses(
  items: readonly ConversationSidebarChildItem[],
  extraNeedsYouCount: number
): ConversationSidebarStatusCounts {
  const counts: ConversationSidebarStatusCounts = {
    needsYou: 0,
    working: 0,
    waiting: 0,
    done: 0,
    failed: 0,
    total: items.length
  }
  const keyByStatus: Partial<
    Record<ConversationSidebarItemStatus, keyof Omit<ConversationSidebarStatusCounts, 'total'>>
  > = {
    needs_you: 'needsYou',
    working: 'working',
    waiting: 'waiting',
    done: 'done',
    failed: 'failed'
  }
  for (const item of items) {
    const key = keyByStatus[item.status]
    if (key) {
      counts[key] += 1
    }
  }
  counts.needsYou = Math.max(counts.needsYou, extraNeedsYouCount)
  return counts
}

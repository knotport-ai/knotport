import { FileText, Globe, MessagesSquare, TerminalSquare } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotItemStatusIcon } from '@/components/bots/items/BotItemStatusIcon'
import type { ChatTabItem } from '@/components/tab-bar/strip/ChatTabStrip'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import {
  stripMarkdownForPlainText,
  type ConversationThread
} from '@/store/slices/ui/conversation-threads'
import type { Bot } from '../../../../shared/bot-types'
import type { ConversationTabLiveStatus } from './use-conversation-tab-statuses'

export const ASSOCIATED_TAB_PREFIX = 'assoc:'
export const THREAD_TAB_PREFIX = 'thread:'

export function toAssociatedTabStripId(associatedTabId: string): string {
  return `${ASSOCIATED_TAB_PREFIX}${associatedTabId}`
}

export function fromAssociatedTabStripId(stripId: string): string | null {
  return stripId.startsWith(ASSOCIATED_TAB_PREFIX)
    ? stripId.slice(ASSOCIATED_TAB_PREFIX.length)
    : null
}

export function toThreadTabStripId(threadId: string): string {
  return `${THREAD_TAB_PREFIX}${threadId}`
}

export function fromThreadTabStripId(stripId: string): string | null {
  return stripId.startsWith(THREAD_TAB_PREFIX) ? stripId.slice(THREAD_TAB_PREFIX.length) : null
}

export function buildConversationThreadTabItems(
  threads: readonly ConversationThread[]
): ChatTabItem[] {
  return threads.map((thread) => ({
    id: toThreadTabStripId(thread.id),
    name: stripMarkdownForPlainText(thread.title).replace(/\s+/g, ' ').trim() || thread.title,
    associated: true,
    thread: true,
    icon: <MessagesSquare className="size-3.5 shrink-0 text-muted-foreground" />
  }))
}

function AssociatedTabIcon({
  tab,
  bots
}: {
  tab: ConversationAssociatedTab
  bots: readonly Bot[]
}): React.JSX.Element {
  if (tab.botId) {
    const matched = bots.find(
      (candidate) =>
        candidate.id === tab.botId && (!tab.botHostId || candidate.hostId === tab.botHostId)
    )
    if (matched) {
      return <BotAvatar bot={matched} className="size-3.5 shrink-0 rounded-[4px] text-3xs" />
    }
  }
  if (tab.kind === 'agent-chat' && tab.agent) {
    return <AgentTypeIcon agentType={tab.agent} size={13} className="shrink-0" />
  }
  if (tab.kind === 'terminal') {
    return <TerminalSquare className="size-3.5 shrink-0 text-muted-foreground" />
  }
  if (tab.kind === 'browser') {
    return <Globe className="size-3.5 shrink-0 text-muted-foreground" />
  }
  return <FileText className="size-3.5 shrink-0 text-muted-foreground" />
}

function AssociatedTabStatusMark({
  status
}: {
  status: ConversationTabLiveStatus | undefined
}): React.JSX.Element | null {
  if (!status || status === 'idle' || status === 'waiting') {
    return null
  }
  if (status === 'working') {
    return (
      <span
        aria-hidden
        data-live-generating="true"
        className="inline-flex size-2.5 shrink-0 items-center justify-center"
      >
        <AgentWorkingSpinner className="size-2.5" />
      </span>
    )
  }
  if (status === 'needs_you') {
    return <BotItemStatusIcon status="needs_you" className="size-2 shrink-0" />
  }
  if (status === 'done') {
    return <BotItemStatusIcon status="done" className="size-[8.5px] shrink-0" />
  }
  return <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
}

export function buildAssociatedChatTabItems(
  associatedTabs: readonly ConversationAssociatedTab[],
  bots: readonly Bot[],
  statuses: ReadonlyMap<string, ConversationTabLiveStatus>
): ChatTabItem[] {
  return associatedTabs.map((tab) => ({
    id: toAssociatedTabStripId(tab.id),
    name: tab.title,
    associated: true,
    workspaceOpenable: tab.source !== 'file',
    icon: <AssociatedTabIcon tab={tab} bots={bots} />,
    statusBadge: <AssociatedTabStatusMark status={statuses.get(tab.id)} />
  }))
}

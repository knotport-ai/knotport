import type { Bot } from '../../../../../shared/bot-types'
import type { BotItemActivityMark } from '../../../../../shared/bots/bot-item-activity-marks'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import type { ContactRequestView } from '@/components/people/people-view-model'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import type { AgentEntry } from './activity-inbox-agent-entries'
import { buildBotItemEntries, type BotItemsByBot } from './activity-inbox-bot-item-reads'
import type { ActivityInboxEntry } from './activity-inbox-entries'
import { withOpenedEntry } from './activity-inbox-opened'

export function assembleActivityInboxEntries(input: {
  agentEntries: readonly AgentEntry[]
  itemsByBot: BotItemsByBot
  countedBotsByKey: ReadonlyMap<string, Bot>
  itemMarks: Readonly<Record<string, BotItemActivityMark>>
  openedKey: string | null
  accessRequests: readonly HostAccessRequest[]
  incomingFriendRequests: readonly ContactRequestView[]
  bots: readonly Bot[]
  opened: ActivityInboxEntry | null
  allThreads: readonly AgentPaneThread[]
  botOfThread: (thread: AgentPaneThread) => Bot | null
}): readonly ActivityInboxEntry[] {
  const all: ActivityInboxEntry[] = [
    ...input.agentEntries,
    ...buildBotItemEntries(
      input.itemsByBot,
      input.countedBotsByKey,
      input.itemMarks,
      input.openedKey
    )
  ]
  for (const request of input.accessRequests) {
    all.push({
      kind: 'access',
      key: `access:${request.hostId}:${request.requestId}`,
      at: request.createdAt,
      request,
      bot:
        input.bots.find((bot) => bot.id === request.botId && bot.hostId === request.hostId) ?? null
    })
  }
  for (const request of input.incomingFriendRequests) {
    all.push({
      kind: 'friend-request',
      key: `friend-request:${request.id}`,
      at: request.sentAt,
      request
    })
  }
  return withOpenedEntry(all, input.opened, input.allThreads, input.botOfThread)
}

export function summarizePickedActivityEntries(
  pickableEntries: readonly ActivityInboxEntry[],
  pickedKeys: ReadonlySet<string>
): {
  pickedEntries: ActivityInboxEntry[]
  readCount: number
  pickedHasRead: boolean
  pickedHasUnread: boolean
} {
  const isMarkable = (entry: ActivityInboxEntry) => entry.kind === 'agent' || entry.kind === 'item'
  const pickedEntries = pickableEntries.filter((entry) => pickedKeys.has(entry.key))
  const readCount = pickableEntries.filter((entry) => isMarkable(entry) && entry.read).length
  const pickedHasRead = pickedEntries.some((entry) => isMarkable(entry) && entry.read)
  const pickedHasUnread = pickedEntries.some((entry) => isMarkable(entry) && !entry.read)
  return { pickedEntries, readCount, pickedHasRead, pickedHasUnread }
}

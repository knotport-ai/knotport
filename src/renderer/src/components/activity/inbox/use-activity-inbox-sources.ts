import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { readBotItemsSeenVersion, subscribeBotItemsSeen } from '@/lib/bot-items-seen'
import { useAllAgentPaneThreads } from '../threads/use-agent-pane-threads'
import type { Bot } from '../../../../../shared/bot-types'
import { useActivityInboxBotSources } from './ActivityInboxBotRows'
import { usePeople } from '@/components/people/use-people'
import type { ContactRequestView } from '@/components/people/people-view-model'

const NO_BOTS: readonly Bot[] = []
const NO_FRIEND_REQUESTS: readonly ContactRequestView[] = []

export function useActivityInboxSources() {
  const { storeData, allThreads } = useAllAgentPaneThreads({ inbox: true })
  const allBots = useSyncExternalStore(subscribeToBotChanges, readBots)
  const botsEnabled = useAppStore(selectBotsEnabled)
  const bots = botsEnabled ? allBots : NO_BOTS
  const sources = useActivityInboxBotSources()
  const people = usePeople()
  const incomingFriendRequests =
    people.snapshot.kind === 'ready' ? people.snapshot.incoming : NO_FRIEND_REQUESTS
  const seenVersion = useSyncExternalStore(subscribeBotItemsSeen, readBotItemsSeenVersion)
  const itemMarks = useAppStore((s) => s.botItemActivityMarks)

  return {
    storeData,
    allThreads,
    allBots,
    botsEnabled,
    bots,
    sources,
    incomingFriendRequests,
    seenVersion,
    itemMarks
  }
}

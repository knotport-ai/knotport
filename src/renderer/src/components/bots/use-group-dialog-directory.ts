import { useMemo, useSyncExternalStore } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useBots } from '@/lib/bot-catalog'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { getChatClientStore } from '../people/chat-client-store'
import type { ContactView } from '../people/people-view-model'
import { usePeople } from '../people/use-people'
import { useLiveGroupDialogSelection, withUnlistedMembers } from './bot-group-members-dialog-roster'
import { withHostedBotNames } from './BotGroupMembersDialogUnified'

const NO_CONTACTS: readonly ContactView[] = []

export function useGroupDialogDirectory(group?: BotGroup, unifiedGroup?: GroupConversationView) {
  const listedBots = useBots()
  const chatStore = getChatClientStore()
  const chatSnapshot = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const { snapshot: peopleSnapshot } = usePeople()
  const contacts = peopleSnapshot.kind === 'ready' ? peopleSnapshot.contacts : NO_CONTACTS
  const selfAccountId = peopleSnapshot.kind === 'ready' ? peopleSnapshot.accountId : null
  const isEditing = group !== undefined || unifiedGroup !== undefined
  const canMix = !isPairedWebClientWindow() && (!group || group.hostId === LOCAL_EXECUTION_HOST_ID)
  const hostedBots =
    chatSnapshot.status === 'ready'
      ? chatSnapshot.botDirectory?.previewEnrollment?.inspection?.accountHostedBots
      : undefined
  const allBots = useMemo(
    () =>
      withHostedBotNames(canMix ? withUnlistedMembers(listedBots, group) : listedBots, hostedBots),
    [canMix, listedBots, group, hostedBots]
  )
  const manyHosts = !isPairedWebClientWindow() && new Set(allBots.map((bot) => bot.hostId)).size > 1
  const {
    initialPeople,
    savedKeys,
    initialMentionable,
    selectedPeople,
    setSelectedPeople,
    selected,
    setSelected,
    mentionableByBotId,
    setMentionableByBotId
  } = useLiveGroupDialogSelection({
    unifiedGroup,
    group,
    selfAccountId,
    allBots
  })

  return {
    chatSnapshot,
    peopleSnapshot,
    contacts,
    selfAccountId,
    isEditing,
    canMix,
    allBots,
    manyHosts,
    initialPeople,
    savedKeys,
    initialMentionable,
    selectedPeople,
    setSelectedPeople,
    selected,
    setSelected,
    mentionableByBotId,
    setMentionableByBotId
  }
}

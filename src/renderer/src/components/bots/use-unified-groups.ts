// Renderer hook subscribing to unified `GroupConversationView`s from `window.api.chat`.
import { useSyncExternalStore } from 'react'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { getChatClientStore } from '../people/chat-client-store'

const EMPTY_GROUPS: readonly GroupConversationView[] = []

export function useUnifiedGroups(): {
  accountId: AccountId | null
  reachable: boolean
  groupsLoaded: boolean
  groups: readonly GroupConversationView[]
} {
  const store = getChatClientStore()
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  if (snapshot.status !== 'ready') {
    return { accountId: null, reachable: false, groupsLoaded: false, groups: EMPTY_GROUPS }
  }
  return {
    accountId: snapshot.accountId,
    reachable: snapshot.reachable,
    groupsLoaded: snapshot.groups !== undefined,
    groups: snapshot.groups ?? EMPTY_GROUPS
  }
}

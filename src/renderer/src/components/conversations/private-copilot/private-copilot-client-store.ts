// Account-scoped renderer client store for Group/People Private Copilot.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type {
  PrivateCopilotConversationSnapshot,
  PrivateCopilotSnapshot
} from '../../../../../shared/conversations/private-copilot'

type PrivateCopilotClientState = {
  snapshot: PrivateCopilotSnapshot
  hydrated: boolean
  setSnapshot: (snapshot: PrivateCopilotSnapshot) => void
}

export const usePrivateCopilotClientStore = create<PrivateCopilotClientState>((set) => ({
  snapshot: { status: 'off' },
  hydrated: false,
  setSnapshot: (snapshot) => set({ snapshot, hydrated: true })
}))

let subscriberCount = 0
let stopIpcSubscription: (() => void) | null = null

function retainPrivateCopilotSubscription(): () => void {
  subscriberCount += 1
  if (subscriberCount === 1) {
    const api = window.api?.chat
    if (api?.onPrivateCopilotChanged) {
      stopIpcSubscription = api.onPrivateCopilotChanged((event) => {
        usePrivateCopilotClientStore.getState().setSnapshot(event.snapshot)
      })
    }
    if (api?.privateCopilotSnapshot) {
      void api
        .privateCopilotSnapshot()
        .then((snapshot) => {
          usePrivateCopilotClientStore.getState().setSnapshot(snapshot)
        })
        .catch(() => undefined)
    }
  }
  return () => {
    subscriberCount = Math.max(0, subscriberCount - 1)
    if (subscriberCount === 0) {
      stopIpcSubscription?.()
      stopIpcSubscription = null
    }
  }
}

export function usePrivateCopilotConversation(
  accountId: AccountId,
  conversationId: ConversationId | null | undefined,
  override?: PrivateCopilotConversationSnapshot | null
): PrivateCopilotConversationSnapshot | null {
  useEffect(() => {
    if (override !== undefined) {
      return undefined
    }
    return retainPrivateCopilotSubscription()
  }, [override])

  const live = usePrivateCopilotClientStore((state) => {
    if (
      !conversationId ||
      state.snapshot.status !== 'ready' ||
      state.snapshot.accountId !== accountId
    ) {
      return null
    }
    return state.snapshot.conversations[conversationId] ?? null
  })

  return override !== undefined ? override : live
}

// Subscribes to delegations for a unified Group or 1:1 People DM conversation via `chatClientStore`
// and exposes typed actions (`accept`, `askBack`, `answer`, `complete`, `decline`, `withdraw`, `create`).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import type {
  ConversationId,
  DelegationId,
  ServerMessageId
} from '../../../../shared/conversations/chat-view'
import type {
  DelegationPurpose,
  DelegationSenderInput,
  DelegationTargetInput,
  DelegationView
} from '../../../../shared/conversations/delegation-wire'
import { chatErrorSentence, getChatClientStore } from '../people/chat-client-store'
import { shareStructure } from '../people/chat-snapshot-sharing'
import { useChatStoreSelection } from '../people/use-chat-store-selection'
import type { InlineDelegationActions } from './InlineDelegationBlock'

export type ConversationDelegationsState = {
  delegations: DelegationView[]
  byOriginMessageId: ReadonlyMap<string, DelegationView>
  byId: ReadonlyMap<DelegationId, DelegationView>
  busyId: DelegationId | null
  actions: InlineDelegationActions
  createDelegation: (args: {
    from?: DelegationSenderInput
    to: DelegationTargetInput
    purpose: DelegationPurpose
    subject: string
    details?: string
    passToOwner?: boolean
    replyToMessageId?: ServerMessageId | null
  }) => Promise<DelegationView | null>
  refresh: () => Promise<void>
}

export function useConversationDelegations(
  conversationId: ConversationId | null | undefined
): ConversationDelegationsState {
  const store = getChatClientStore()
  const { ready, convRevision } = useChatStoreSelection((snapshot, chatStore) => {
    const isReady = snapshot.status === 'ready'
    return {
      ready: isReady,
      convRevision:
        conversationId && isReady ? chatStore.getConversationRevision(conversationId) : 0
    }
  })
  const [delegations, setDelegations] = useState<DelegationView[]>(() =>
    conversationId
      ? (store.getCachedDelegations(conversationId) ?? []).filter(
          (d) => d.conversationId === conversationId
        )
      : []
  )
  const [busyId, setBusyId] = useState<DelegationId | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    const api = store.api
    if (!api || !conversationId) {
      setDelegations([])
      return
    }
    const res = await store.fetchDelegations(conversationId)
    if (res.ok) {
      setDelegations(res.value.filter((d) => d.conversationId === conversationId))
    }
  }, [store, conversationId])

  useEffect(() => {
    if (!conversationId) {
      setDelegations([])
      return
    }
    const cached = store.getCachedDelegations(conversationId)
    const fromCache = cached ? cached.filter((d) => d.conversationId === conversationId) : []
    setDelegations((prev) => shareStructure(prev, fromCache))
    let cancelled = false
    if (!store.api || !ready) {
      return
    }
    void store.fetchDelegations(conversationId).then(
      (res) => {
        if (!cancelled && res.ok) {
          const fetched = res.value.filter((d) => d.conversationId === conversationId)
          setDelegations((prev) => shareStructure(prev, fetched))
        }
      },
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [store, conversationId, ready, convRevision])

  const upsertLocal = useCallback(
    (next: DelegationView): void => {
      if (conversationId && next.conversationId !== conversationId) {
        return
      }
      setDelegations((prev) => {
        const idx = prev.findIndex((d) => d.id === next.id)
        const updated =
          idx === -1 ? [next, ...prev] : prev.map((item, i) => (i === idx ? next : item))
        if (conversationId) {
          store.setCachedDelegations(conversationId, updated)
        }
        return updated
      })
    },
    [store, conversationId]
  )

  const runAction = useCallback(
    async (
      delegation: DelegationView,
      work: () => Promise<
        | { ok: true; value: DelegationView }
        | { ok: false; error: Parameters<typeof chatErrorSentence>[0] }
      >
    ): Promise<void> => {
      setBusyId(delegation.id)
      try {
        const res = await work()
        if (!res.ok) {
          toast.error(chatErrorSentence(res.error))
          return
        }
        upsertLocal(res.value)
      } finally {
        setBusyId((cur) => (cur === delegation.id ? null : cur))
      }
    },
    [upsertLocal]
  )

  const actions = useMemo<InlineDelegationActions>(
    () => ({
      onAccept: async (delegation) => {
        const api = getChatClientStore().api
        if (!api) {
          return
        }
        await runAction(delegation, () =>
          api.acceptDelegation({
            delegationId: delegation.id,
            expectedFromState: delegation.state,
            expectedVersion: delegation.version
          })
        )
      },
      onAskBack: async (delegation, questionText) => {
        const api = getChatClientStore().api
        if (!api) {
          return
        }
        await runAction(delegation, () =>
          api.askBackDelegation({
            delegationId: delegation.id,
            questionText,
            expectedFromState: delegation.state,
            expectedVersion: delegation.version
          })
        )
      },
      onAnswer: async (delegation, answerText) => {
        const api = getChatClientStore().api
        if (!api) {
          return
        }
        await runAction(delegation, () =>
          api.answerDelegation({
            delegationId: delegation.id,
            answerText,
            expectedFromState: delegation.state,
            expectedVersion: delegation.version
          })
        )
      },
      // Nothing else about it has to wait for a comment, so it is not marked busy.
      onComment: async (delegation, text) => {
        const res = await getChatClientStore().api?.commentDelegation({
          delegationId: delegation.id,
          text
        })
        if (!res?.ok) {
          if (res) {
            toast.error(chatErrorSentence(res.error))
          }
          return false
        }
        upsertLocal(res.value)
        return true
      },
      onComplete: async (delegation, resultText, resultAttachmentIds) => {
        const api = getChatClientStore().api
        if (!api) {
          return
        }
        await runAction(delegation, () =>
          api.completeDelegation({
            delegationId: delegation.id,
            resultText,
            resultAttachmentIds,
            expectedFromState: delegation.state,
            expectedVersion: delegation.version
          })
        )
      },
      onDecline: async (delegation, reason) => {
        const api = getChatClientStore().api
        if (!api) {
          return
        }
        await runAction(delegation, () =>
          api.declineDelegation({
            delegationId: delegation.id,
            reason: reason ?? null,
            expectedFromState: delegation.state,
            expectedVersion: delegation.version
          })
        )
      },
      onWithdraw: async (delegation) => {
        const api = getChatClientStore().api
        if (!api) {
          return
        }
        await runAction(delegation, () =>
          api.withdrawDelegation({
            delegationId: delegation.id,
            expectedFromState: delegation.state,
            expectedVersion: delegation.version
          })
        )
      }
    }),
    [runAction, upsertLocal]
  )

  const createDelegation = useCallback(
    async (args: {
      from?: DelegationSenderInput
      to: DelegationTargetInput
      purpose: DelegationPurpose
      subject: string
      details?: string
      passToOwner?: boolean
      replyToMessageId?: ServerMessageId | null
    }): Promise<DelegationView | null> => {
      const api = getChatClientStore().api
      if (!api || !conversationId) {
        return null
      }
      const res = await api.createDelegation({ conversationId, ...args })
      if (!res.ok) {
        toast.error(chatErrorSentence(res.error))
        return null
      }
      upsertLocal(res.value.delegation)
      return res.value.delegation
    },
    [conversationId, upsertLocal]
  )

  const byOriginMessageId = useMemo(() => {
    const map = new Map<string, DelegationView>()
    for (const d of delegations) {
      map.set(d.originMessageId, d)
    }
    return map
  }, [delegations])

  const byId = useMemo(() => {
    const map = new Map<DelegationId, DelegationView>()
    for (const d of delegations) {
      map.set(d.id, d)
    }
    return map
  }, [delegations])

  return {
    delegations,
    byOriginMessageId,
    byId,
    busyId,
    actions,
    createDelegation,
    refresh
  }
}

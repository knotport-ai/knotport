// Local-first non-blocking SQLite reads with deduplicated background server catch-up
// for conversation message history and delegations.
import type { ChatResult, ConversationId } from '../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../shared/conversations/delegation-wire'
import { shared } from '../people-run'
import type { WithSyncAuth } from '../people-service'
import {
  callChatApi,
  CHAT_OFF_RESULT,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-runner'
import { DEFAULT_HISTORY_PAGE_LIMIT } from './chat-store-ops'
import type { ChatSyncClient } from './chat-sync-client'

const DELEGATION_REFRESH_TTL_MS = 15_000

export type LocalFirstHistoryPage<TView extends { messages: readonly unknown[] }> = {
  view: TView
  needsServerFetch: boolean
  fetchBeforeSequence: number | null
}

export async function loadHistoryPageLocalFirst<TView extends { messages: readonly unknown[] }>(
  ctx: {
    session: ActiveChatSession
    client: ChatSyncClient
    withAuth: WithSyncAuth
    cb: ChatSessionRunnerCallbacks
  },
  conversationId: ConversationId,
  options: { beforeSequence?: number | null; limit?: number },
  readLocal: () => Promise<LocalFirstHistoryPage<TView> | null>
): Promise<ChatResult<TView>> {
  const { session: s, client, withAuth, cb } = ctx
  const local = await readLocal()
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!local) {
    return { ok: false, error: { kind: 'not-found' } }
  }
  if (!local.needsServerFetch) {
    return { ok: true, value: local.view }
  }
  const limit = options.limit ?? DEFAULT_HISTORY_PAGE_LIMIT
  const runFetch = async (): Promise<ChatResult<void>> => {
    const fetched = await callChatApi(s, withAuth, cb, (auth) =>
      client.listMessages(auth, {
        conversationId,
        beforeSequence: local.fetchBeforeSequence,
        limit
      })
    )
    if (!cb.isCurrent(s)) {
      return CHAT_OFF_RESULT
    }
    if (!fetched.ok) {
      return fetched
    }
    await s.store.applyHistoryPage(
      conversationId,
      fetched.value.messages,
      fetched.value.has_more,
      local.fetchBeforeSequence
    )
    if (!cb.isCurrent(s)) {
      return CHAT_OFF_RESULT
    }
    s.receipts.flush()
    cb.emit([conversationId])
    return { ok: true, value: undefined }
  }

  // Initial open: return cached SQLite messages immediately and backfill older gaps silently.
  if (options.beforeSequence == null && local.view.messages.length > 0) {
    void shared(s.historyBackfills, conversationId, runFetch).catch(() => undefined)
    return { ok: true, value: local.view }
  }

  const fetched =
    options.beforeSequence == null
      ? await shared(s.historyBackfills, conversationId, runFetch)
      : await runFetch()
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!fetched.ok) {
    return options.beforeSequence == null || local.view.messages.length > 0
      ? { ok: true, value: local.view }
      : fetched
  }
  const refreshed = await readLocal()
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  return refreshed
    ? { ok: true, value: refreshed.view }
    : { ok: false, error: { kind: 'not-found' } }
}

export async function listDelegationsLocalFirst(
  ctx: {
    session: ActiveChatSession
    client: ChatSyncClient
    withAuth: WithSyncAuth
    cb: ChatSessionRunnerCallbacks
    now?: () => number
  },
  args: {
    conversationId: ConversationId
    state?: 'open' | 'settled' | 'all'
    limit?: number
  }
): Promise<ChatResult<DelegationView[]>> {
  const { session, client, withAuth, cb, now } = ctx
  const local = await session.store.listDelegations(args.conversationId, {
    state: args.state,
    limit: args.limit
  })
  if (!cb.isCurrent(session)) {
    return CHAT_OFF_RESULT
  }
  const clock = now ?? Date.now
  const lastRefreshedAt = session.delegationRefreshAt.get(args.conversationId) ?? 0
  if (
    !session.delegationRefreshes.has(args.conversationId) &&
    clock() - lastRefreshedAt >= DELEGATION_REFRESH_TTL_MS
  ) {
    void shared(session.delegationRefreshes, args.conversationId, async () => {
      const fetched = await callChatApi(session, withAuth, cb, (auth) =>
        client.listDelegations(auth, {
          conversationId: args.conversationId,
          state: 'all',
          limit: 200
        })
      )
      if (!cb.isCurrent(session) || !fetched.ok) {
        return
      }
      session.delegationRefreshAt.set(args.conversationId, clock())
      if (fetched.value.length === 0) {
        return
      }
      const before = await session.store.listDelegations(args.conversationId, {
        state: 'all',
        limit: 200
      })
      if (!cb.isCurrent(session)) {
        return
      }
      const beforeById = new Map(before.map((item) => [item.id, item]))
      const changed = fetched.value.some((snap) => {
        const existing = beforeById.get(snap.delegation_id)
        return (
          !existing ||
          snap.version > existing.version ||
          (snap.version === existing.version &&
            (snap.state !== existing.state || snap.updated_at !== existing.updatedAt))
        )
      })
      if (!changed) {
        return
      }
      await session.store.upsertDelegations(fetched.value)
      if (cb.isCurrent(session)) {
        cb.emit([args.conversationId])
      }
    }).catch(() => undefined)
  }
  return { ok: true, value: local }
}

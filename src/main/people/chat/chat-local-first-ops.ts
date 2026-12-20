// Local-first non-blocking SQLite reads with deduplicated background server catch-up
// for conversation message history and delegations.
import { randomUUID } from 'node:crypto'
import type {
  BotId,
  ChatResult,
  ClientMessageId,
  ConversationId,
  DirectConversationView,
  EditMessageArgs,
  MessageView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import { projectDeletedMessageView } from './chat-store-projectors'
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

export async function readLocalRecentMessagesOp(
  session: ActiveChatSession | null,
  isCurrent: () => boolean,
  conversationId: ConversationId,
  limit = 20
): Promise<MessageView[]> {
  if (!session) {
    return []
  }
  await session.store.ready()
  if (!isCurrent()) {
    return []
  }
  const page = session.store.getGroupView(conversationId)
    ? await session.store.readGroupHistoryPage(conversationId, { limit })
    : await session.store.readHistoryPage(conversationId, { limit })
  return page?.view.messages ?? []
}

export async function resolveTriggerClientMessageIdOp(
  session: ActiveChatSession | null,
  isCurrent: () => boolean,
  conversationId: ConversationId,
  serverMessageId: ServerMessageId
): Promise<ClientMessageId | null> {
  const messages = await readLocalRecentMessagesOp(session, isCurrent, conversationId, 30)
  return messages.find((m) => m.serverId === serverMessageId)?.clientId ?? null
}

export async function enqueueLocalBotReplyOp(
  session: ActiveChatSession,
  isCurrent: () => boolean,
  args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    clientId: ClientMessageId
    senderBotId: BotId
    body: string
    metadata?: Record<string, unknown>
  }
): Promise<ChatResult<MessageView>> {
  await session.store.ready()
  if (!isCurrent() || (args.expectedAccountId && args.expectedAccountId !== session.accountId)) {
    return CHAT_OFF_RESULT
  }
  if (!session.store.hasConversation(args.conversationId)) {
    return { ok: false, error: { kind: 'not-found' } }
  }
  const value = await session.outbox.enqueue({
    conversationId: args.conversationId,
    clientId: args.clientId,
    body: args.body,
    senderKind: 'bot',
    senderBotId: args.senderBotId,
    kind: 'bot_reply',
    metadata: args.metadata
  })
  return { ok: true, value }
}

export async function openDirectConversationOp(
  ctx: {
    session: ActiveChatSession
    client: ChatSyncClient
    cb: ChatSessionRunnerCallbacks
  },
  peerAccountId: AccountId
): Promise<ChatResult<DirectConversationView>> {
  const { session: s, client, cb } = ctx
  await s.store.ready()
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  const existing = s.store.getConversationByPeer(peerAccountId)
  if (existing) {
    return { ok: true, value: existing }
  }
  const opId = randomUUID()
  return shared(s.opens, peerAccountId, async () => {
    const opened = await callChatApi(s, s.withAuth, cb, (auth) =>
      client.openDirectConversation(auth, { clientOperationId: opId, peerAccountId })
    )
    if (!cb.isCurrent(s)) {
      return CHAT_OFF_RESULT
    }
    if (!opened.ok) {
      return opened
    }
    const view = await s.store.upsertConversation(opened.value)
    if (!cb.isCurrent(s)) {
      return CHAT_OFF_RESULT
    }
    if (!view) {
      return { ok: false, error: { kind: 'not-found' } }
    }
    cb.emit([view.id])
    s.receipts.flush()
    return { ok: true, value: view }
  })
}

export async function changeMessageOp(
  ctx: {
    session: ActiveChatSession
    client: ChatSyncClient
    cb: ChatSessionRunnerCallbacks
  },
  args: EditMessageArgs | Pick<EditMessageArgs, 'conversationId' | 'messageId'>
): Promise<ChatResult<void>> {
  const { session: s, client, cb } = ctx
  const res = await callChatApi(s, s.withAuth, cb, (auth) =>
    'body' in args ? client.editMessage(auth, args) : client.deleteMessage(auth, args)
  )
  if (!res.ok || !cb.isCurrent(s)) {
    return res.ok ? CHAT_OFF_RESULT : res
  }
  const stored = await s.store.acknowledgeSentMessage(res.value)
  const view = res.value.deleted_at ? projectDeletedMessageView(res.value) : stored
  if (cb.isCurrent(s) && view) {
    cb.emit([args.conversationId], [view])
  }
  return { ok: true, value: undefined }
}

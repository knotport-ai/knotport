// In-memory mock ChatApi and live-message pusher for the Track B long-chat benchmark fixture.
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import type {
  ActiveAgentRunView,
  BotId,
  ChatChangedEvent,
  ChatSnapshot,
  ClientMessageId,
  ConversationId,
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  ClientMessageIdSchema,
  ServerMessageIdSchema
} from '../../../../shared/conversations/chat-view'
import { FIXTURE_NOW } from '../../component-fixtures/fixture-people'
import {
  BENCH_ME_ID,
  BENCH_PAGE_SIZE,
  makeBenchUuid,
  type BenchChatDataset
} from './conversation-transcript-memory-bench-data'

type LiveMessageContent = Pick<MessageView, 'body'> &
  Partial<
    Pick<
      MessageView,
      | 'clientId'
      | 'senderId'
      | 'senderKind'
      | 'senderBotId'
      | 'kind'
      | 'state'
      | 'serverId'
      | 'serverSeq'
      | 'mentions'
      | 'metadata'
    >
  >

export function createBenchChatApi(datasets: BenchChatDataset[]): {
  api: ChatApi
  replaceLiveMessage: (message: MessageView) => void
  setAgentRuns: (conversationId: ConversationId, runs: ActiveAgentRunView[]) => void
  pushLiveMessage: (
    mode: 'direct' | 'group',
    chatIndex: number,
    content?: string | LiveMessageContent
  ) => MessageView
} {
  const activeAgentRunsByConversation: Partial<Record<ConversationId, ActiveAgentRunView[]>> = {}
  let revision = 1
  const listeners = new Set<(event: ChatChangedEvent) => void>()
  const buildSnapshot = (): ChatSnapshot => {
    const conversationsByPeer: Record<string, DirectConversationView> = {}
    for (const item of datasets) {
      conversationsByPeer[item.contact.id] = item.directConversation
    }
    return {
      status: 'ready',
      accountId: BENCH_ME_ID,
      reachable: true,
      realtimeConnected: true,
      revision,
      activeAgentRunsByConversation: { ...activeAgentRunsByConversation },
      conversationsByPeer,
      groups: datasets.map((item) => item.groupConversation),
      botDirectory: {
        registeredLocalIds: [] satisfies readonly BotId[],
        syncState: 'idle',
        failure: null,
        retryAt: null,
        off: false,
        blockedBy: null
      }
    }
  }
  const slicePage = (
    list: readonly MessageView[],
    beforeSequence: number | null | undefined,
    limit = BENCH_PAGE_SIZE
  ) => {
    const end =
      beforeSequence != null
        ? list.findIndex((msg) => (msg.serverSeq ?? 0) >= beforeSequence)
        : list.length
    const resolvedEnd = end === -1 ? list.length : end
    const start = Math.max(0, resolvedEnd - limit)
    const slice = list.slice(start, resolvedEnd)
    return {
      messages: slice,
      hasMore: start > 0,
      nextBeforeSequence: start > 0 ? (slice[0]?.serverSeq ?? null) : null
    }
  }
  const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
  const notFound = () =>
    Promise.resolve({ ok: false as const, error: { kind: 'not-found' as const } })
  const apiStub = {
    snapshot: () => Promise.resolve(buildSnapshot()),
    refreshBotDirectory: () => Promise.resolve(true),
    rebindBots: () => Promise.resolve(false),
    onChanged: (cb: (event: ChatChangedEvent) => void) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    open: ({ person }: { person: AccountId }) => {
      const found = datasets.find((d) => d.contact.id === person)
      return found ? ok(found.directConversation) : notFound()
    },
    history: ({
      conversationId,
      beforeSequence,
      limit
    }: {
      conversationId: ConversationId
      beforeSequence?: number | null
      limit?: number
    }) => {
      const found = datasets.find((d) => d.directConversation.id === conversationId)
      return found
        ? ok({
            conversation: found.directConversation,
            ...slicePage(found.directMessages, beforeSequence, limit)
          })
        : notFound()
    },
    groupHistory: ({
      conversationId,
      beforeSequence,
      limit
    }: {
      conversationId: ConversationId
      beforeSequence?: number | null
      limit?: number
    }) => {
      const found = datasets.find((d) => d.groupConversation.id === conversationId)
      return found
        ? ok({
            conversation: found.groupConversation,
            ...slicePage(found.groupMessages, beforeSequence, limit)
          })
        : notFound()
    },
    send: ({
      conversationId,
      clientId,
      text
    }: {
      conversationId: ConversationId
      clientId: ClientMessageId
      text: string
    }) =>
      ok({
        clientId,
        serverId: ServerMessageIdSchema.parse(makeBenchUuid('0193c900', 0, Date.now() % 1_000_000)),
        conversationId,
        serverSeq: 999_999,
        senderId: BENCH_ME_ID,
        senderKind: 'person' as const,
        senderBotId: null,
        kind: 'text' as const,
        body: text,
        createdAt: new Date().toISOString(),
        state: 'read' as const,
        failureReason: null
      }),
    retry: () => notFound(),
    discard: () => ok(undefined),
    editMessage: () => ok(undefined),
    deleteMessage: () => ok(undefined),
    markRead: () => ok(undefined),
    listDelegations: () => ok([]),
    ensureScope: () =>
      Promise.resolve({ scopeId: 'bench', kind: 'people', files: [], updatedAt: Date.now() }),
    privateCopilotSnapshot: () =>
      Promise.resolve({ status: 'ready', accountId: BENCH_ME_ID, conversations: {} }),
    onPrivateCopilotChanged: () => () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture benchmark stub implements every ChatApi method invoked by ContactChat and UnifiedGroupChat.
  const api = apiStub as unknown as ChatApi

  const publish = (convId: ConversationId, pushedMessages?: MessageView[]): void => {
    revision += 1
    const event: ChatChangedEvent = {
      snapshot: buildSnapshot(),
      touchedConversationIds: [convId],
      // As with IPC, event payloads and history reads have independent object identities.
      pushedMessages: structuredClone(pushedMessages)
    }
    for (const listener of listeners) {
      listener(event)
    }
  }

  const setAgentRuns = (conversationId: ConversationId, runs: ActiveAgentRunView[]): void => {
    activeAgentRunsByConversation[conversationId] = runs
    publish(conversationId)
  }

  const pushLiveMessage = (
    mode: 'direct' | 'group',
    chatIndex: number,
    content?: string | LiveMessageContent
  ): MessageView => {
    const item = datasets[chatIndex]!
    const list = mode === 'direct' ? item.directMessages : item.groupMessages
    const convId = mode === 'direct' ? item.directConversation.id : item.groupConversation.id
    const nextSeq = list.length + 1
    const msg: MessageView = {
      clientId: ClientMessageIdSchema.parse(
        makeBenchUuid(mode === 'direct' ? '550e3000' : '550e4000', chatIndex, nextSeq)
      ),
      serverId: ServerMessageIdSchema.parse(
        makeBenchUuid(mode === 'direct' ? '0193d100' : '0193d200', chatIndex, nextSeq)
      ),
      conversationId: convId,
      serverSeq: nextSeq,
      senderId: item.contact.id,
      senderKind: 'person',
      senderBotId: null,
      kind: 'text',
      body:
        typeof content === 'string'
          ? content
          : `Live incoming update #${nextSeq} verifying zero-drift tail follow.`,
      createdAt: new Date(FIXTURE_NOW + nextSeq * 1000).toISOString(),
      state: 'read',
      failureReason: null,
      ...(typeof content === 'object' ? content : {})
    }
    list.push(msg)
    if (mode === 'direct') {
      item.directConversation = {
        ...item.directConversation,
        latestSequence: msg.serverSeq ?? item.directConversation.latestSequence,
        readSequence: msg.serverSeq ?? item.directConversation.readSequence,
        deliveredSequence: msg.serverSeq ?? item.directConversation.deliveredSequence,
        lastMessage: msg,
        updatedAt: msg.createdAt
      }
    } else {
      item.groupConversation = {
        ...item.groupConversation,
        latestSequence: msg.serverSeq ?? item.groupConversation.latestSequence,
        readSequence: msg.serverSeq ?? item.groupConversation.readSequence,
        deliveredSequence: msg.serverSeq ?? item.groupConversation.deliveredSequence,
        lastMessage: msg,
        updatedAt: msg.createdAt
      }
    }
    delete activeAgentRunsByConversation[convId]
    publish(convId, [msg])
    return msg
  }

  const replaceLiveMessage = (message: MessageView): void => {
    const direct = datasets.find((item) => item.directConversation.id === message.conversationId)
    const group = datasets.find((item) => item.groupConversation.id === message.conversationId)
    const messages = direct?.directMessages ?? group?.groupMessages
    const index = messages?.findIndex(({ clientId }) => clientId === message.clientId) ?? -1
    if (messages && index >= 0) {
      messages[index] = message
      publish(message.conversationId, [message])
    }
  }

  return { api, setAgentRuns, pushLiveMessage, replaceLiveMessage }
}

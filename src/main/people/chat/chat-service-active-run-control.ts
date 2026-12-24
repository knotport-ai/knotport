// Keeps the runs a chat shows true to the server's own list, and stops one of them. Run events are not
// replayed, so a run that ended while this computer was away would otherwise look alive for good.
import type {
  ChatResult,
  ConversationId,
  DirectConversationView
} from '../../../shared/conversations/chat-view'
import type { ActiveAgentRunListEntry } from '../../../shared/conversations/agent-run-wire'
import { shared } from '../people-run'
import type { WithSyncAuth } from '../people-service'
import type { ChatServiceAgentRunBridge } from './chat-service-agent-runs'
import {
  callChatApi,
  CHAT_OFF_RESULT,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-state'
import { ChatRequestError, type ChatSyncClient } from './chat-sync-client'

/** Opening a chat reads its history many times over; its runs need reading once. */
const OPEN_REFRESH_TTL_MS = 15_000
/** On connecting, the chats with bots that were active last are read, a few at a time. */
const MAX_CONNECT_REFRESHES = 30
const CONNECT_REFRESH_CONCURRENCY = 4

type Context = {
  session: ActiveChatSession
  client: ChatSyncClient
  withAuth: WithSyncAuth
  cb: ChatSessionRunnerCallbacks
  now: () => number
}

type SessionReads = {
  session: ActiveChatSession
  /** The server is older than the list, so events are all there is. */
  unsupported: boolean
  readAt: Map<ConversationId, number>
  inFlight: Map<ConversationId, Promise<void>>
  askedForRun: Set<string>
}

type BotConversation = Pick<DirectConversationView, 'id' | 'botMembers' | 'updatedAt'>

export class ChatServiceActiveRunControl {
  private reads: SessionReads | null = null

  constructor(
    private readonly context: () => Context | null,
    private readonly runs: ChatServiceAgentRunBridge
  ) {}

  /** The chat was opened, or read again. */
  opened(conversationId: ConversationId): void {
    const ctx = this.context()
    const lastRead = ctx && this.readsOf(ctx).readAt.get(conversationId)
    if (ctx && (lastRead == null || ctx.now() - lastRead >= OPEN_REFRESH_TTL_MS)) {
      void this.refresh(conversationId)
    }
  }

  /** The connection is new or back: anything may have ended meanwhile. */
  async connected(): Promise<void> {
    const ctx = this.context()
    if (!ctx) {
      return
    }
    await ctx.session.store.ready()
    if (!ctx.cb.isCurrent(ctx.session)) {
      return
    }
    // The server may have been updated since.
    this.readsOf(ctx).unsupported = false
    const known = new Set(this.runs.conversationsWithActiveRuns())
    const withBots: BotConversation[] = [
      ...Object.values(ctx.session.store.listConversationsByPeer()).filter(
        (conversation) => conversation !== undefined
      ),
      ...ctx.session.store.listGroups()
    ]
      .filter(({ id, botMembers }) => !known.has(id) && Boolean(botMembers?.length))
      .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    const pending = [
      ...known,
      ...withBots.slice(0, MAX_CONNECT_REFRESHES).map((conversation) => conversation.id)
    ]
    const worker = async (): Promise<void> => {
      for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
        await this.refresh(next)
      }
    }
    await Promise.all(Array.from({ length: CONNECT_REFRESH_CONCURRENCY }, worker))
  }

  /** A progress event does not say who asked; the list does. Read once for each such run. */
  requesterUnknown(conversationId: ConversationId, runId: string): void {
    const ctx = this.context()
    const reads = ctx && this.readsOf(ctx)
    if (reads && !reads.askedForRun.has(runId)) {
      reads.askedForRun.add(runId)
      void this.refresh(conversationId)
    }
  }

  /** Replaces the conversation's known runs with the server's list. */
  refresh(conversationId: ConversationId): Promise<void> {
    const ctx = this.context()
    if (!ctx) {
      return Promise.resolve()
    }
    const { session, client, withAuth, cb } = ctx
    const reads = this.readsOf(ctx)
    if (reads.unsupported) {
      return Promise.resolve()
    }
    return shared(reads.inFlight, conversationId, async () => {
      reads.readAt.set(conversationId, ctx.now())
      const askedAt = this.runs.changeMark()
      let listed: ActiveAgentRunListEntry[] | null = null
      const read = await callChatApi(session, withAuth, cb, async (auth) => {
        try {
          listed = await client.listActiveAgentRuns(auth, { conversationId })
        } catch (error) {
          if (!(error instanceof ChatRequestError) || error.statusCode !== 404) {
            throw error
          }
          reads.unsupported = error.errorCode === undefined
        }
      })
      if (read.ok && listed && cb.isCurrent(session)) {
        this.runs.replaceActiveRuns(conversationId, listed, askedAt)
      }
    })
  }

  /** Stops a run and the work it handed on. One that had already ended is as stopped as the person wanted. */
  async cancel(args: { conversationId: ConversationId; runId: string }): Promise<ChatResult<void>> {
    const ctx = this.context()
    if (!ctx) {
      return CHAT_OFF_RESULT
    }
    const { session, client, withAuth, cb } = ctx
    const canceled = await callChatApi(session, withAuth, cb, (auth) =>
      client.cancelAgentRun(auth, { runId: args.runId, includeChildren: true })
    )
    if (!cb.isCurrent(session)) {
      return CHAT_OFF_RESULT
    }
    if (canceled.ok) {
      this.runs.recordLocalRunEnded(canceled.value)
      return { ok: true, value: undefined }
    }
    if (canceled.error.kind === 'refused' || canceled.error.kind === 'not-found') {
      await this.refresh(args.conversationId)
      if (cb.isCurrent(session) && !this.runs.isActive(args.conversationId, args.runId)) {
        return { ok: true, value: undefined }
      }
    }
    return canceled
  }

  private readsOf(ctx: Context): SessionReads {
    if (this.reads?.session !== ctx.session) {
      this.reads = {
        session: ctx.session,
        unsupported: false,
        readAt: new Map(),
        inFlight: new Map(),
        askedForRun: new Set()
      }
    }
    return this.reads
  }
}

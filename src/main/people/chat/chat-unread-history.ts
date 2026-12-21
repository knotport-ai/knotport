import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { WithSyncAuth } from '../people-service'
import type { ChatSyncClient } from './chat-sync-client'
import type { SyncApplyOutcome } from './chat-store-sync'
import { DEFAULT_HISTORY_PAGE_LIMIT } from './chat-store-ops'
import {
  callChatApi,
  enqueueChatSyncWork,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-state'

const MAX_CONCURRENT = 4
const PAGES_PER_BATCH = 4
const running = new WeakSet<ActiveChatSession>()

/** One bounded pass now, then yield between passes to incoming chat events and receipts. */
export async function resumeUnreadHistory(
  s: ActiveChatSession,
  client: ChatSyncClient,
  withAuth: WithSyncAuth,
  cb: ChatSessionRunnerCallbacks,
  outcome: SyncApplyOutcome
): Promise<void> {
  if (!outcome.conversationsNeedingHistoryFill.length || running.has(s)) {
    return
  }
  const current = (): boolean => cb.isCurrent(s) && !s.stopped
  const queue = outcome.conversationsNeedingHistoryFill.map(
    (id): { id: ConversationId; before: number | null } => ({
      id,
      before: outcome.historyFloors?.[id] ?? null
    })
  )
  running.add(s)
  async function batch(): Promise<void> {
    const filled = new Set<ConversationId>()
    const jobs = queue.splice(0, MAX_CONCURRENT)
    await Promise.all(
      jobs.map(async (job) => {
        const { id } = job
        for (let i = 0; i < PAGES_PER_BATCH && current(); i++) {
          const view = s.store.getConversationView(id) ?? s.store.getGroupView(id)
          if (
            !view ||
            view.latestSequence <= view.readSequence ||
            (job.before !== null && job.before <= view.readSequence + 1)
          ) {
            return
          }
          const page = await callChatApi(s, withAuth, cb, (auth) =>
            client.listMessages(auth, {
              conversationId: id,
              limit: DEFAULT_HISTORY_PAGE_LIMIT,
              beforeSequence: job.before
            })
          )
          if (!page.ok || !current()) {
            return
          }
          const { messages, has_more: more } = page.value
          if (!messages.length && more) {
            return
          }
          const oldest = Math.min(...messages.map((message) => message.conversation_sequence))
          if (more && job.before !== null && oldest >= job.before) {
            return
          }
          await s.store.applyHistoryPage(id, messages, more, job.before)
          cb.onMessageSnapshotsObserved?.(messages)
          filled.add(id)
          if (!current() || !more || oldest <= view.readSequence + 1) {
            return
          }
          job.before = oldest
        }
        if (current()) {
          queue.push(job)
        }
      })
    )
    if (current() && filled.size) {
      cb.emit([...filled])
    }
    if (!current() || !queue.length) {
      running.delete(s)
      return
    }
    setImmediate(() => {
      if (!current()) {
        running.delete(s)
        return
      }
      void enqueueChatSyncWork(s, cb, batch).catch(() => running.delete(s))
    })
  }
  try {
    await batch()
  } catch (error) {
    running.delete(s)
    throw error
  }
}

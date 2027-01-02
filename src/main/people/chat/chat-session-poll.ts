// Demand-driven background polling with exponential backoff for an `ActiveChatSession`: runs only
// while realtime push is disconnected, sync has no head or is unfinished, or outgoing messages await delivery.
import {
  callChatApi,
  CHAT_POLL_MS,
  enqueueChatSyncWork,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-runner'
import { runChatSyncCycle } from './chat-session-sync'
import type { ChatSyncClient } from './chat-sync-client'

const MAX_POLL_BACKOFF_MS = 120_000

function needsSync(s: ActiveChatSession): boolean {
  return !s.realtimeConnected || s.syncUnfinished || !s.store.getSyncHead()
}

function needsBackgroundPoll(s: ActiveChatSession): boolean {
  return needsSync(s) || s.store.hasUndeliveredOutgoing()
}

export function scheduleChatSessionPollIfNeeded(
  s: ActiveChatSession,
  ports: { client: ChatSyncClient; pollMs?: number },
  cb: ChatSessionRunnerCallbacks
): void {
  if (s.stopped || !cb.isCurrent(s)) {
    return
  }
  if (!needsBackgroundPoll(s)) {
    if (s.pollTimer) {
      clearTimeout(s.pollTimer)
      s.pollTimer = null
    }
    return
  }
  if (s.pollTimer) {
    return
  }
  const baseMs = ports.pollMs ?? CHAT_POLL_MS
  const waitMs = Math.min(baseMs * 2 ** Math.min(s.pollFailures, 6), MAX_POLL_BACKOFF_MS)
  s.pollTimer = setTimeout(() => {
    s.pollTimer = null
    if (cb.isCurrent(s) && !s.stopped) {
      void runPollTick(s, ports, cb)
        .catch((error: unknown) => {
          if (cb.isCurrent(s) && !s.stopped) {
            s.pollFailures += 1
          }
          console.warn('[people-chat] background poll failed:', error)
        })
        .finally(() => scheduleChatSessionPollIfNeeded(s, ports, cb))
    }
  }, waitMs)
  s.pollTimer.unref?.()
}

async function runPollTick(
  s: ActiveChatSession,
  ports: { client: ChatSyncClient },
  cb: ChatSessionRunnerCallbacks
): Promise<void> {
  if (needsSync(s)) {
    await enqueueChatSyncWork(s, cb, () => runChatSyncCycle(s, ports.client, s.withAuth, cb, false))
    return
  }
  if (s.store.hasUndeliveredOutgoing()) {
    const list = await callChatApi(s, s.withAuth, cb, (auth) =>
      ports.client.listConversations(auth)
    )
    if (list.ok && cb.isCurrent(s)) {
      const changed = await s.store.refreshConversationSnapshots(list.value.conversations)
      if (cb.isCurrent(s) && changed.length > 0) {
        cb.emit(changed)
      }
    }
  }
  s.receipts.flush()
  s.outbox.drain()
}

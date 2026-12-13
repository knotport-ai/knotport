// A bot chat's open items as live or ended, from its host's status feed: whether the chat's own turn
// and each worker's chat session still run, failed or stopped on a usage limit.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { botTarget } from '@/lib/bot-hosts'
import { useNow } from '@/lib/window-activity/use-now'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import type { ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import {
  chatTaskRun,
  chatTaskSessionFacts,
  type ChatTaskRun,
  type ChatTaskSessionFacts
} from '../../../../shared/bots/bot-chat-task-run'

export type ChatTaskRuns = {
  /** The chat's own session, when the feed has it. */
  chatFacts: ChatTaskSessionFacts | undefined
  runOf: (task: ChatTask) => ChatTaskRun
}

type Facts = Record<string, ChatTaskSessionFacts>

/** A /clear moved the chat to a new session; its status is keyed by that one. */
function chatSessionId(chat: Pick<BotChatTreeChat, 'chatId' | 'liveSessionId'>): string {
  return chat.liveSessionId ?? chat.chatId
}

const NO_WORKERS: readonly BotChatTreeWorker[] = []

/** `chat`: null while the read has no such chat, so a caller can hold the hook before it returns. */
export function useChatTaskRuns(bot: Bot, chat: BotChatTreeChat | null): ChatTaskRuns {
  const target = botTarget(bot)
  const feed = useMemo(() => getStructuredAgentSessionStatusFeed(target), [target])
  useEffect(() => feed.activate(), [feed])
  const running = chat?.running ?? NO_WORKERS
  const finished = chat?.finished ?? NO_WORKERS
  const workers = useMemo(() => {
    const byKey = new Map<string, BotChatTreeWorker>()
    for (const worker of [...running, ...finished]) {
      byKey.set(worker.key, worker)
    }
    return byKey
  }, [running, finished])
  const ownSession = chat ? chatSessionId(chat) : null
  const sessionIds = useMemo(
    () => [
      ...(ownSession ? [ownSession] : []),
      ...[...workers.values()].flatMap((worker) => (worker.sessionId ? [worker.sessionId] : []))
    ],
    [ownSession, workers]
  )
  const live = chat?.live ?? 'idle'
  // A minute clock retires a usage-limit stop once its reset passes.
  const now = useNow(60_000)
  // One string for the sessions this chat reads, so a change elsewhere on the host re-renders nothing.
  const read = useCallback(() => {
    const snapshot = feed.getSnapshot()
    const facts: Facts = {}
    for (const sessionId of sessionIds) {
      const summary = snapshot.get(sessionId)
      if (summary) {
        facts[sessionId] = chatTaskSessionFacts(summary, now)
      }
    }
    return JSON.stringify(facts)
  }, [feed, sessionIds, now])
  const key = useSyncExternalStore(feed.subscribe, read)
  return useMemo(() => {
    const facts: Facts = JSON.parse(key)
    const chatFacts = ownSession ? facts[ownSession] : undefined
    const workersOf = (task: ChatTask): BotChatTreeWorker[] =>
      task.workerKeys.flatMap((workerKey) => workers.get(workerKey) ?? [])
    return {
      chatFacts,
      runOf: (task) =>
        chatTaskRun({
          task,
          workers: workersOf(task),
          chatLive: live,
          ...(chatFacts ? { chatFacts } : {}),
          workerFacts: (worker) => (worker.sessionId ? facts[worker.sessionId] : undefined)
        })
    }
  }, [key, ownSession, workers, live])
}

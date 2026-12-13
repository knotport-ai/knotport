// A paused bot's own chats take no orchestration mail; pausing atomically freezes active turns and
// child workers, and resuming delivers what they held.
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { stopChat } from '../external-conversations/external-conversation-chat'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { stopWorkerAndHelpers } from '../runtime/rpc/methods/orchestration/worker/worker-stop'
import type { StopMutation } from '../runtime/rpc/methods/orchestration/worker/stop/single-worker-stop'
import type { BotController } from './bot-controller'
import { isBotOwnChat } from './bot-own-chat'
import { botOfSession } from './bot-session-tabs'

type BotMailRuntime = {
  bots: Pick<BotController, 'list'>
  getOrchestrationDb: () => OrchestrationDb
}

export type FreezePausedBotResult = {
  cancelledSessions: string[]
  stoppedWorkers: string[]
}

export type FreezePausedBotDeps = {
  listRecords?: () => readonly { sessionId: string; location: { workspaceId: string } }[]
  cancelSession?: (sessionId: string) => Promise<unknown>
  stopWorker?: (dispatchId: string) => Promise<unknown>
  mutation?: StopMutation
}

/** Whether `sessionId` is one of a paused bot's own chats: its mail waits unread until the bot is
 *  resumed. Workers running in the bot's home keep taking theirs. */
export function pausedBotChatHoldsMail(runtime: BotMailRuntime, sessionId: string): boolean {
  if (!botOfSession(runtime.bots, sessionId)?.paused) {
    return false
  }
  const store = readAgentSessionRecordStore()
  const record = store?.getRecord(sessionId)
  return Boolean(store && record && isBotOwnChat(record, runtime.getOrchestrationDb(), store))
}

/**
 * Atomic kill switch on `bot.paused = true`: cancels every active structured chat session belonging
 * to `bot` and stops every active child worker (and nested helpers) spawned by those sessions.
 */
export async function freezePausedBot(
  runtime: BotMailRuntime,
  bot: Pick<Bot, 'id' | 'chatSessionId'>,
  deps: FreezePausedBotDeps = {}
): Promise<FreezePausedBotResult> {
  const bots = runtime.bots.list()
  const db = runtime.getOrchestrationDb()
  const records = deps.listRecords
    ? deps.listRecords()
    : (readAgentSessionRecordStore()?.listRecords() ?? [])

  const sessionIds = new Set<string>()
  if (bot.chatSessionId) {
    sessionIds.add(bot.chatSessionId)
  }
  for (const record of records) {
    if (botOfHomeWorkspace(bots, record.location.workspaceId)?.id === bot.id) {
      sessionIds.add(record.sessionId)
    }
  }

  const cancelSession =
    deps.cancelSession ??
    ((sessionId: string) => stopChat(getStructuredAgentSessionHost(), { sessionId }))
  const stopWorker =
    deps.stopWorker ??
    ((dispatchId: string) =>
      stopWorkerAndHelpers(runtime as KnotportRuntimeService, dispatchId, deps.mutation))

  const activeWorkerIds =
    sessionIds.size > 0
      ? [
          ...new Set(
            db
              .listDispatchesCreatedByAny({ knotportSessionIds: [...sessionIds], paneKeys: [] }, 0)
              .map((entry) => entry.id)
          )
        ]
      : []

  const cancelledSessions: string[] = []
  const stoppedWorkers: string[] = []

  await Promise.all([
    ...[...sessionIds].map(async (sessionId) => {
      try {
        await cancelSession(sessionId)
        cancelledSessions.push(sessionId)
      } catch (error: unknown) {
        console.warn('[bots] failed to cancel active session during pause freeze', {
          botId: bot.id,
          sessionId,
          error
        })
      }
    }),
    ...activeWorkerIds.map(async (dispatchId) => {
      try {
        await stopWorker(dispatchId)
        stoppedWorkers.push(dispatchId)
      } catch (error: unknown) {
        console.warn('[bots] failed to stop active worker during pause freeze', {
          botId: bot.id,
          dispatchId,
          error
        })
      }
    })
  ])

  return { cancelledSessions, stoppedWorkers }
}

/** On resume a bot's chats take the mail they held as after any busy period: each gets its idle
 *  edge's redrive, and its queue looks again at the cards it walked past. */
export function releaseHeldBotMail(
  runtime: BotMailRuntime & { redriveStructuredSessionMail: (sessionId: string) => void },
  bot: Pick<Bot, 'id'>
): void {
  const store = readAgentSessionRecordStore()
  if (!store) {
    return
  }
  const bots = runtime.bots.list()
  const db = runtime.getOrchestrationDb()
  for (const record of store.listRecords()) {
    if (
      botOfHomeWorkspace(bots, record.location.workspaceId)?.id === bot.id &&
      isBotOwnChat(record, db, store)
    ) {
      runtime.redriveStructuredSessionMail(record.sessionId)
      getStructuredAgentSessionHost()?.wakeQueuedMessages(record.sessionId)
    }
  }
}

import { observeBotFailure } from '../providers/failover/bot-failover-reservation'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  botGroupRoomOfSession,
  isPeopleBotSession,
  markBotGroupRoomUnread
} from './bot-group-runtime'
import type { BotGroupRoomOfSession } from '../runtime/agent-session/lifecycle/structured-agent-session-mobile-attention'
import type { BotRecentChatsSection } from './bot-recent-chats'
import type { BotTurnNoteRead } from './bot-active-work'
import { isRegisteredLookOpening } from './bot-look-around-runtime'
import { createBotTurnAudience } from './bot-turn-audience'
import { createBotTurnNotes } from './bot-turn-notes'
import type { Bot } from '../../shared/bot-types'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import type { BotItemMail } from './bot-items-schema'
import type {
  TurnEndedRows,
  TurnEndedVerdict
} from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { StructuredAgentSessionRequestFailure } from '../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { createBotIdleItemChatRouter } from './bot-idle-item-chat'
import { botItemMailRead } from './bot-item-handling'
import { turnCompacted } from './bot-turn-rows'
import { noteBotGroupMemberReply } from './bot-group-latest'
import { handleBotSessionUsageLimitTurnEnd } from './bot-session-provider-failover'

/** A bot session's turn ended, its work too: settle the request it answered. */
export function botTurnEnded(
  runtime: KnotportRuntimeService,
  sessionId: string,
  turnId: string,
  ended?: TurnEndedVerdict
): void {
  const record = readAgentSessionRecordStore()?.getRecord(sessionId)
  const endedTurn = record
    ? {
        provider: record.provider,
        hasPendingProviderSwitch: Boolean(record.pendingProviderSwitch)
      }
    : undefined
  void handleBotSessionUsageLimitTurnEnd(runtime, sessionId, ended?.outcome, endedTurn).catch(
    (error: unknown) => console.warn('[bots] auto provider failover on turn end failed', error)
  )
  void import('../runtime/rpc/methods/orchestration/messaging/bot-request-outcome')
    .then(({ settleBotRequestTurn }) => settleBotRequestTurn(runtime, sessionId, turnId, ended))
    .catch((error: unknown) => console.warn('[bots] could not settle a bot request turn', error))
}

/** A bot session's reply is final: raise its group room and note the reply there. */
function botTurnReplied(runtime: KnotportRuntimeService, sessionId: string, turnId: string): void {
  // However the turn ended, items whose owner comment it took are no longer being worked on.
  runtime.botItems?.handling?.turnEnded(sessionId, botItemMailRead(runtime))
  markBotGroupRoomUnread(runtime, sessionId)
  void noteBotGroupMemberReply(runtime, sessionId, turnId).catch((error: unknown) =>
    console.warn('[bot-groups] could not note a reply for the sidebar', error)
  )
}

/** Bot session work the runtime base needs but only the whole runtime can do. */
export type BotSessionHooks = {
  turnEnded: (sessionId: string, turnId: string, ended?: TurnEndedVerdict) => void
  turnReplied: (sessionId: string, turnId: string) => void
  /** A chat's request failed; only a bot's tells its senders why. */
  requestFailed: (failure: StructuredAgentSessionRequestFailure) => void
  groupRoomOf: (sessionId: string) => BotGroupRoomOfSession | null
  /** What a bot's other chats did lately, for a turn of one of its chats the owner may hear it in. */
  recentChats: (botId: string, sessionId: string) => Promise<BotRecentChatsSection | null>
  /** The turn's own notes (`BotTurnNotes.turnNote`), for a turn starting now. */
  unansweredQuestionNote: BotTurnNoteRead
  /** Whether every turn of this chat is its owner's: no teammate, group or connector asker. */
  ownerOnlyChat: (sessionId: string) => boolean
  /** A bot's chats on this host, closed ones too, each with whether it takes mail. */
  chatsOf: (bot: Bot, sessionId: string) => Promise<BotChatRow[]>
  /** Stores an owner item change's mail for its chat; true once nothing is owed. */
  sendItemMail: (mail: BotItemMail) => Promise<boolean>
  /** A chat's turn ended, with its rows: a compaction makes its notes say again what they said, and an
   *  owner turn that left something only the owner would notice, or a worker's report untold, gets one
   *  follow-up turn. */
  turnEndedRows: (
    sessionId: string,
    turnId: string,
    readItems: (since: number | null) => Promise<TurnEndedRows>
  ) => void
}

export function botSessionHooks(runtime: KnotportRuntimeService): BotSessionHooks {
  const bots = createBotLookupIndex(() => runtime.bots.list())
  const botAt = (sessionId: string): Bot | null => {
    const record = readAgentSessionRecordStore()?.getRecord(sessionId)
    return record ? bots.byHome(record.location.workspaceId) : null
  }
  const routeIdleItem = createBotIdleItemChatRouter()
  const audience = createBotTurnAudience({
    getOrchestrationDb: () => runtime.getOrchestrationDb(),
    listAutomationRuns: () => runtime.listAutomationRuns(),
    showAutomation: (id) => runtime.showAutomation(id),
    lookAround: {
      botOfLook: (sessionId) => runtime.lookAround.botOfLook(sessionId),
      botOfTidyUp: (sessionId) => runtime.lookAround.botOfTidyUp(sessionId)
    }
  })
  const notes = createBotTurnNotes({
    audience,
    recentChats: (botId, sessionId) =>
      import('./bot-recent-chats').then(({ readBotRecentChats }) =>
        readBotRecentChats(runtime, botId, sessionId)
      ),
    activeWork: (botId, scope) =>
      import('./bot-active-work-read').then(({ readBotActiveWork }) =>
        readBotActiveWork(runtime, botId, scope)
      ),
    bot: (botId) => runtime.bots.list().find((bot) => bot.id === botId) ?? null,
    routeIdleItems: (botId, sessionId, candidates) => {
      const bot = bots.byId(botId)
      const records = bot ? readAgentSessionRecordStore() : null
      return bot && records
        ? routeIdleItem(bot, records, sessionId, candidates, runtime.bots.list())
        : undefined
    },
    isLookOpening: (botId, sessionId, clientMessageId) =>
      isRegisteredLookOpening(runtime, botId, sessionId, clientMessageId)
  })
  return {
    turnEnded: (sessionId, turnId, ended) => botTurnEnded(runtime, sessionId, turnId, ended),
    turnReplied: (sessionId, turnId) => {
      botTurnReplied(runtime, sessionId, turnId)
      const bot = botAt(sessionId)
      if (bot) {
        void import('./bot-worker-report-backstop')
          .then(({ backUpWorkerReports }) =>
            backUpWorkerReports(runtime, { sessionId, bot }, { on: 'reply', turnId })
          )
          .catch((error: unknown) =>
            console.warn("[bots] a reply was not checked for a worker's report", error)
          )
      }
    },
    // Failover decides first, so senders hear the request continues on another agent.
    requestFailed: (failure) => {
      runtime.botItems?.handling?.failed(failure.sessionId)
      const done =
        failure.kind === 'turn' && failure.outcome === 'failure'
          ? observeBotFailure(failure.sessionId, failure.id)
          : undefined
      void import('../providers/failover/request-provider-failover')
        .then(({ failOverBotRequest }) => failOverBotRequest(runtime, failure))
        .catch((error: unknown) => console.warn('[bots] provider failover failed', error))
        .finally(() => {
          if (done) {
            done()
            getStructuredAgentSessionHost()?.wakeQueuedMessages(failure.sessionId)
          }
        })
        .then(() => import('../runtime/rpc/methods/orchestration/messaging/bot-request-outcome'))
        .then(({ settleBotRequestFailure }) => settleBotRequestFailure(runtime, failure))
        .catch((error: unknown) =>
          console.warn('[bots] could not settle a failed bot request', error)
        )
    },
    groupRoomOf: (sessionId) => botGroupRoomOfSession(runtime, sessionId),
    recentChats: (botId, sessionId) =>
      isPeopleBotSession(runtime, sessionId)
        ? Promise.resolve(null)
        : notes.recentChats(botId, sessionId),
    unansweredQuestionNote: (sessionId, ...args) =>
      isPeopleBotSession(runtime, sessionId)
        ? Promise.resolve(null)
        : notes.turnNote(sessionId, ...args),
    ownerOnlyChat: (sessionId) =>
      !isPeopleBotSession(runtime, sessionId) && audience(sessionId).kind === 'owner',
    chatsOf: async (bot, sessionId) => {
      const { readBotChats } = await import('../runtime/rpc/methods/bots-chats')
      return readBotChats(runtime, bot, sessionId, true)
    },
    sendItemMail: async (mail) => {
      const { sendBotItemMail } = await import('../runtime/rpc/methods/bots-items-mail')
      return sendBotItemMail(runtime, mail)
    },
    turnEndedRows: (sessionId, turnId, readItems) => {
      const bot = botAt(sessionId)
      if (!bot) {
        return
      }
      const owners = !isPeopleBotSession(runtime, sessionId) && audience(sessionId).kind === 'owner'
      void readItems(null)
        .then(async (journal) => {
          if (turnCompacted(journal, turnId)) {
            notes.forget(sessionId)
          } else if (owners) {
            const { backUpWorkerReports } = await import('./bot-worker-report-backstop')
            // A turn asked to tell its owner a worker's result has one follow-up already.
            if (await backUpWorkerReports(runtime, { sessionId, bot }, { on: 'end', turnId })) {
              return
            }
            const { selfCheckBotTurn } = await import('./bot-turn-self-check-runtime')
            await selfCheckBotTurn(runtime, { sessionId, turnId, botId: bot.id, journal })
          }
        })
        .catch((error: unknown) => console.warn('[bots] turn self-check failed', error))
        // The turn read what its workers reported, so folders nothing holds any more can go.
        .then(async () => {
          const { tidyWorkerFoldersAfterTurn } = await import('./bot-worker-folder-cleanup')
          await tidyWorkerFoldersAfterTurn(runtime)
        })
        .catch((error: unknown) => console.warn('[bots] worker folders were not tidied', error))
    }
  }
}

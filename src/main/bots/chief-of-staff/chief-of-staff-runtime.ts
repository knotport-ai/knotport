import { sessionCallerOf } from '../../runtime/orchestration/addressing/orchestration-caller-identity'
import { BOT_ITEM_STATUSES, type BotItem } from '../../../shared/bots/bot-items'
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  formatKnotportSessionAddress,
  isKnotportSessionId
} from '../../../shared/agent-session/identity/knotport-session-address'
import { getContextAdapterRuntime } from '../../context-adapters/context-adapter-runtime'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { RpcContext } from '../../runtime/rpc/core'
import { readBotChats } from '../../runtime/rpc/methods/bots-chats'
import { routeBotMail } from '../../runtime/rpc/methods/orchestration/messaging/bot-chat-address'
import {
  readRuntimeCosActivityEvents,
  readRuntimeCosFailedAutomations,
  readRuntimeCosSessions
} from './chief-of-staff-runtime-readers'
import {
  ChiefOfStaffService,
  type RawBotItemSnapshot,
  type RawWorkerSnapshot
} from './chief-of-staff-service'
import { ChiefOfStaffStore, defaultChiefOfStaffDbPath } from './chief-of-staff-store'

const storesByPath = new Map<string, ChiefOfStaffStore>()

export function getChiefOfStaffStore(
  dbPath: string = defaultChiefOfStaffDbPath()
): ChiefOfStaffStore {
  let store = storesByPath.get(dbPath)
  if (!store) {
    store = new ChiefOfStaffStore(dbPath)
    storesByPath.set(dbPath, store)
  }
  return store
}

export function closeChiefOfStaffStoresForTests(): void {
  for (const store of storesByPath.values()) {
    store.close()
  }
  storesByPath.clear()
}

/** Projects an SSOT `BotItem` view onto the raw snapshot shape consumed by `ChiefOfStaffService`. */
export function projectBotItemViewToCosSnapshot(
  view: BotItem,
  fallbackBotName?: string
): RawBotItemSnapshot {
  return {
    uid: view.uid,
    number: view.number,
    botId: view.owner.botId,
    botName: view.owner.name ?? fallbackBotName ?? view.owner.botId,
    title: view.title,
    status: view.status,
    chatId: view.chat.id,
    waitingOn: view.wait?.text ?? null,
    updatedAt: view.lastActivityAt,
    questions: (view.question?.decisions ?? []).map((decision) => {
      const recommendedIndex = decision.replies.findIndex((reply) => reply.recommended)
      return {
        prompt: decision.question,
        options: decision.replies.map((reply) => reply.label),
        ...(recommendedIndex !== -1 ? { recommended: recommendedIndex } : {})
      }
    })
  }
}

/** Builds a ChiefOfStaffService bound to the live Knotport runtime and current RPC context. */
export function createRuntimeChiefOfStaffService(
  runtime: KnotportRuntimeService,
  rpcContext?: RpcContext
): ChiefOfStaffService {
  const store = getChiefOfStaffStore()
  const contextRuntime = getContextAdapterRuntime()

  return new ChiefOfStaffService({
    store,
    listBots: () => runtime.bots.list(),
    getBotRuntimeStatus: async (bot) => {
      if (bot.paused) {
        return { status: 'paused', activeChatCount: 0 }
      }
      const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
      const statusRows = runtime.getAgentStatusSnapshotFn?.() ?? []
      const working = statusRows.some(
        (row) => row.worktreeId === workspaceId && row.state === 'working'
      )
      const chats = await readBotChats(runtime, bot, null, false).catch(() => [])
      return { status: working ? 'working' : 'idle', activeChatCount: chats.length }
    },
    listBotItems: async ({ botIds, statuses, since, limit }) => {
      const itemsStore = runtime.botItems.openedStore()
      if (!itemsStore || botIds.length === 0) {
        return []
      }
      const botsById = new Map(runtime.bots.list().map((bot) => [bot.id, bot]))
      const targetStatuses = statuses && statuses.length > 0 ? statuses : BOT_ITEM_STATUSES
      const allRecords = (
        await Promise.all(
          botIds.map(async (botId) => {
            try {
              const res = await itemsStore.list({ botId, statuses: targetStatuses, limit })
              return res.items
            } catch {
              return []
            }
          })
        )
      ).flat()
      const filteredRecords =
        since !== undefined && since !== null
          ? allRecords.filter((record) => record.lastActivityAt >= since)
          : allRecords
      const sorted = filteredRecords
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
        .slice(0, limit)
      const views = await runtime.botItems.views(sorted).catch(() => [])
      return views.map((view) =>
        projectBotItemViewToCosSnapshot(view, botsById.get(view.owner.botId)?.name)
      )
    },
    listWorkers: async ({ since, limit }) => {
      const bots = runtime.bots.list()
      const botByWorkspace = new Map<string, Bot>(
        bots.map((bot) => [folderWorkspaceKey(bot.folderWorkspaceId), bot])
      )
      const statusRows = runtime.getAgentStatusSnapshotFn?.() ?? []
      const orchestrationByPane = runtime.agentOrchestrationByPaneKey() ?? {}
      const workers: RawWorkerSnapshot[] = []
      const seenDispatchIds = new Set<string>()
      for (const row of statusRows) {
        const orch = row.orchestration ?? orchestrationByPane[row.paneKey]
        if (!orch?.dispatchId || seenDispatchIds.has(orch.dispatchId)) {
          continue
        }
        seenDispatchIds.add(orch.dispatchId)
        const updatedAt = row.stateStartedAt ?? Date.now()
        if (since !== undefined && since !== null && updatedAt < since) {
          continue
        }
        const bot = row.worktreeId ? botByWorkspace.get(row.worktreeId) : undefined
        workers.push({
          dispatchId: orch.dispatchId,
          botId: bot?.id ?? null,
          botName: bot?.name ?? null,
          title: orch.taskTitle ?? row.prompt ?? `Worker ${orch.dispatchId}`,
          status: 'active',
          updatedAt,
          worktreeId: row.worktreeId ?? null
        })
      }
      return workers.slice(0, limit)
    },
    listSessions: (params) => readRuntimeCosSessions(runtime, params),
    listActivityEvents: async (params) => readRuntimeCosActivityEvents(runtime, params),
    listFailedAutomations: async (params) => readRuntimeCosFailedAutomations(runtime, params),
    connectors: {
      listConnections: () => contextRuntime.registry.listConnections(),
      searchItems: ({ since, provider, limit }) =>
        contextRuntime.indexDb
          .search({
            query: '',
            connectorIds: provider ? [provider] : undefined,
            after: since ?? undefined,
            limit
          })
          .map((hit) => hit.item),
      syncReadOnly: async (connectorId, accountId) => {
        await contextRuntime.registry.syncAccount(connectorId, accountId)
      },
      listPendingApprovals: () => contextRuntime.approvalQueue.listPendingApprovals()
    },
    dispatchDelegationMail: async ({ cosBot, targetBot, subject, body, type, chat, item }) => {
      if (!rpcContext) {
        throw new Error('Delegation mail requires an active runtime RPC context.')
      }
      // An authenticated delegation belongs to the sending chat, even when the
      // bot has opened a different Home since this turn started.
      const caller = sessionCallerOf(rpcContext.orchestrationCaller)
      const cosSessionId =
        cosBot.chatSessionId && isKnotportSessionId(cosBot.chatSessionId)
          ? cosBot.chatSessionId
          : null
      const fromAddress =
        caller?.address ??
        (cosSessionId ? formatKnotportSessionAddress(cosSessionId) : `bot:${cosBot.name}`)
      const routed = await routeBotMail(rpcContext, {
        sender: caller ?? {
          address: fromAddress,
          terminalHandle: null,
          paneKey: null,
          knotportSessionId: cosSessionId
        },
        from: fromAddress,
        to: `bot:${targetBot.name}`,
        routing: { run: undefined },
        params: {
          subject,
          body,
          type,
          ...(chat ? { chat } : {}),
          ...(item ? { item } : {})
        }
      })
      if ('receipt' in routed && routed.receipt && typeof routed.receipt === 'object') {
        const receipt = routed.receipt as Record<string, unknown>
        const message =
          receipt.message && typeof receipt.message === 'object'
            ? (receipt.message as Record<string, unknown>)
            : null
        const messageId =
          typeof message?.id === 'string'
            ? message.id
            : typeof receipt.messageId === 'string'
              ? receipt.messageId
              : null
        const targetChatId =
          typeof receipt.chatId === 'string' ? receipt.chatId : chat && chat !== 'new' ? chat : null
        return { messageId, targetChatId }
      }
      return { messageId: null, targetChatId: chat && chat !== 'new' ? chat : null }
    },
    getMessageStatus: (messageId) => {
      try {
        const message = runtime.getOrchestrationDb().getMessageById(messageId)
        if (!message) {
          return null
        }
        return message.read > 0 || message.delivered_at !== null ? 'delivered' : 'pending'
      } catch {
        return null
      }
    }
  })
}

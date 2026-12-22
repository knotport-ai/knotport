import type { Bot } from '../../../shared/bot-types'
import type { ContextConnectionSummary } from '../../../shared/context-adapters/types'
import { isChiefOfStaffBot } from '../../../shared/bots/chief-of-staff-policy'
import type {
  ChiefOfStaffBotDigest,
  ChiefOfStaffConnectorReceipt,
  ChiefOfStaffConnectorStatus,
  ChiefOfStaffDelegation,
  ChiefOfStaffOverview
} from '../../../shared/bots/chief-of-staff-types'
import {
  COS_DEFAULT_LIMIT,
  COS_MAX_LIMIT,
  parseCosSince,
  sanitizeActivityEvent,
  sanitizeApproval,
  sanitizeAutomationFailure,
  sanitizeConnectorItem,
  sanitizeConnectorStatus,
  sanitizeItem,
  sanitizeSession,
  sanitizeWorker
} from './chief-of-staff-sanitizers'
import type { ChiefOfStaffServiceDeps, RawBotItemSnapshot } from './chief-of-staff-service-types'

const RECENT_COMPLETED_WINDOW_MS = 24 * 60 * 60 * 1000

/** Being signed in to an account isn't asking for a copy of it here: only one the owner has synced
 *  before is synced again. */
function mayRefreshIndex(connection: ContextConnectionSummary): boolean {
  return (
    connection.status === 'connected' &&
    connection.capabilities.supportsIncrementalSync &&
    (connection.lastSyncedAt !== undefined || connection.lastError !== undefined)
  )
}

export async function readChiefOfStaffConnectorUpdates(input: {
  deps: ChiefOfStaffServiceDeps
  since?: number | string | null
  provider?: string
  sync?: boolean
  limit: number
}): Promise<{
  providers: ChiefOfStaffConnectorStatus[]
  updates: ChiefOfStaffConnectorReceipt[]
  syncedProviders: string[]
  readOnly: true
}> {
  const since = parseCosSince(input.since)
  const providerFilter = input.provider?.trim().toLowerCase()
  const connections = await input.deps.connectors.listConnections()
  const filtered = providerFilter
    ? connections.filter((conn) => String(conn.connectorId).toLowerCase() === providerFilter)
    : connections
  const syncedProviders: string[] = []
  if (input.sync && input.deps.connectors.syncReadOnly) {
    for (const conn of filtered) {
      if (mayRefreshIndex(conn)) {
        await input.deps.connectors.syncReadOnly(conn.connectorId, conn.accountId)
        syncedProviders.push(String(conn.connectorId))
      }
    }
  }
  const finalConnections =
    syncedProviders.length > 0
      ? (await input.deps.connectors.listConnections()).filter((conn) =>
          providerFilter ? String(conn.connectorId).toLowerCase() === providerFilter : true
        )
      : filtered
  const rawDocs = await input.deps.connectors.searchItems({
    since,
    provider: providerFilter,
    limit: input.limit
  })
  return {
    providers: finalConnections.map(sanitizeConnectorStatus),
    updates: rawDocs
      .filter((doc) => (since === null ? true : doc.updatedAt >= since))
      .slice(0, input.limit)
      .map(sanitizeConnectorItem),
    syncedProviders,
    readOnly: true
  }
}

export async function buildChiefOfStaffOverview(input: {
  deps: ChiefOfStaffServiceDeps
  cosBot: Bot
  generatedAt: number
  since?: number | string | null
  includeConnectorSync?: boolean
  scopeAccess: ChiefOfStaffOverview['scopeAccess']
  reconcileDelegations: (
    cosBotId: string,
    botsById: ReadonlyMap<string, Bot>,
    items: readonly RawBotItemSnapshot[]
  ) => ChiefOfStaffDelegation[]
}): Promise<ChiefOfStaffOverview> {
  const { deps, cosBot, generatedAt, scopeAccess } = input
  const watermark = deps.store.getWatermark(cosBot.id)
  const explicitSince = parseCosSince(input.since)
  const effectiveSince = explicitSince ?? watermark?.lastSweepAt ?? null
  const seenKeys = new Set(watermark?.seenEventKeys ?? [])

  const allBots = deps.listBots()
  const botsById = new Map(allBots.map((bot) => [bot.id, bot]))
  const allBotIds = allBots.map((bot) => bot.id)

  const [runtimeStatuses, rawItems, rawWorkers, rawSessions, rawActivity, rawAutomationFailures] =
    await Promise.all([
      Promise.all(allBots.map((bot) => deps.getBotRuntimeStatus(bot))),
      deps.listBotItems({ botIds: allBotIds, limit: COS_MAX_LIMIT }),
      deps.listWorkers({ since: effectiveSince, limit: COS_DEFAULT_LIMIT }),
      scopeAccess.sessions
        ? deps.listSessions({ since: effectiveSince, limit: COS_DEFAULT_LIMIT })
        : Promise.resolve([]),
      scopeAccess.activity
        ? deps.listActivityEvents({ since: effectiveSince, limit: COS_DEFAULT_LIMIT })
        : Promise.resolve([]),
      scopeAccess.activity
        ? deps.listFailedAutomations({ since: effectiveSince, limit: COS_DEFAULT_LIMIT })
        : Promise.resolve([])
    ])

  const countsByBot = new Map<
    string,
    { needsYou: number; inProgress: number; waiting: number; planned: number; total: number }
  >()
  for (const item of rawItems) {
    if (item.status === 'done' || item.status === 'canceled') {
      continue
    }
    const counts = countsByBot.get(item.botId) ?? {
      needsYou: 0,
      inProgress: 0,
      waiting: 0,
      planned: 0,
      total: 0
    }
    if (item.status === 'needs_you') {
      counts.needsYou += 1
    } else if (item.status === 'working') {
      counts.inProgress += 1
    } else if (item.status === 'waiting') {
      counts.waiting += 1
    } else if (item.status === 'planned') {
      counts.planned += 1
    }
    counts.total += 1
    countsByBot.set(item.botId, counts)
  }

  const bots: ChiefOfStaffBotDigest[] = allBots.map((bot, idx) => ({
    botId: bot.id,
    name: bot.name,
    agent: bot.agent,
    status: runtimeStatuses[idx]?.status ?? (bot.paused ? 'paused' : 'idle'),
    isChiefOfStaff: isChiefOfStaffBot(bot),
    activeChatCount: runtimeStatuses[idx]?.activeChatCount ?? 0,
    openItemCounts: countsByBot.get(bot.id) ?? {
      needsYou: 0,
      inProgress: 0,
      waiting: 0,
      planned: 0,
      total: 0
    }
  }))

  const sanitizedItems = rawItems.map(sanitizeItem)
  const completedFloor = effectiveSince ?? generatedAt - RECENT_COMPLETED_WINDOW_MS
  const needsYou = sanitizedItems.filter((item) => item.status === 'needs_you')
  const inProgress = sanitizedItems.filter(
    (item) => item.status === 'working' || item.status === 'planned'
  )
  const waiting = sanitizedItems.filter((item) => item.status === 'waiting')
  const recentlyCompleted = sanitizedItems.filter(
    (item) =>
      (item.status === 'done' || item.status === 'canceled') && item.updatedAt >= completedFloor
  )

  const sanitizedWorkers = rawWorkers.map(sanitizeWorker)
  const activeWorkers = sanitizedWorkers.filter((worker) => worker.status === 'active')
  const failedWorkers = sanitizedWorkers.filter((worker) => worker.status === 'failed')

  const sessions = rawSessions.map(sanitizeSession)
  const events = rawActivity.map(sanitizeActivityEvent)
  const pendingApprovals = scopeAccess.activity
    ? deps.connectors.listPendingApprovals().map((approval) => sanitizeApproval(approval, botsById))
    : []
  const failedAutomations = rawAutomationFailures.map(sanitizeAutomationFailure)

  let connectorProviders: ChiefOfStaffConnectorStatus[] = []
  let connectorUpdates: ChiefOfStaffConnectorReceipt[] = []
  const syncedProviders: string[] = []
  if (scopeAccess.connectors) {
    const connections = await deps.connectors.listConnections()
    if (input.includeConnectorSync && deps.connectors.syncReadOnly) {
      for (const conn of connections) {
        if (mayRefreshIndex(conn)) {
          try {
            await deps.connectors.syncReadOnly(conn.connectorId, conn.accountId)
            syncedProviders.push(String(conn.connectorId))
          } catch {
            // Read-only sync failure on one provider must not fail the executive digest.
          }
        }
      }
    }
    const refreshedConnections =
      syncedProviders.length > 0 ? await deps.connectors.listConnections() : connections
    connectorProviders = refreshedConnections.map(sanitizeConnectorStatus)
    const rawDocs = await deps.connectors.searchItems({
      since: effectiveSince,
      limit: COS_DEFAULT_LIMIT
    })
    connectorUpdates = rawDocs.map(sanitizeConnectorItem)
  }

  const delegations = input.reconcileDelegations(cosBot.id, botsById, rawItems)

  const candidateKeys: string[] = [
    ...needsYou.map((item) => item.eventKey),
    ...failedWorkers.map((worker) => worker.eventKey),
    ...recentlyCompleted.map((item) => item.eventKey),
    ...pendingApprovals.map((approval) => approval.eventKey),
    ...failedAutomations.map((failure) => failure.eventKey),
    ...events.map((event) => event.eventKey),
    ...connectorUpdates.map((doc) => doc.eventKey),
    ...sessions.map((session) => session.eventKey),
    ...delegations
      .filter((del) => effectiveSince === null || del.updatedAt > effectiveSince)
      .map((del) => `delegation:${del.id}:${del.status}:${del.updatedAt}`)
  ]
  const newEventKeys = [...new Set(candidateKeys)].filter((key) => !seenKeys.has(key))

  return {
    window: {
      since: effectiveSince,
      watermarkAt: watermark?.lastSweepAt ?? null,
      generatedAt,
      hasNewUpdates: newEventKeys.length > 0,
      newEventKeys
    },
    bots,
    items: {
      needsYou,
      inProgress,
      waiting,
      recentlyCompleted,
      activeWorkers,
      failedWorkers
    },
    sessions,
    activity: {
      events,
      pendingApprovals,
      failedAutomations
    },
    connectors: {
      providers: connectorProviders,
      updates: connectorUpdates,
      syncedProviders,
      readOnly: true
    },
    delegations,
    scopeAccess
  }
}

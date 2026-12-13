import type { Bot } from '../../../shared/bot-types'
import type { BotItemStatus } from '../../../shared/bots/bot-items'
import {
  evaluateChiefOfStaffAuthorization,
  type ChiefOfStaffScope,
  type ChiefOfStaffTrustContext
} from '../../../shared/bots/chief-of-staff-policy'
import type {
  ChiefOfStaffActivityEvent,
  ChiefOfStaffApprovalDigest,
  ChiefOfStaffAutomationFailureDigest,
  ChiefOfStaffConnectorReceipt,
  ChiefOfStaffConnectorStatus,
  ChiefOfStaffDelegation,
  ChiefOfStaffDelegationStatus,
  ChiefOfStaffItemDigest,
  ChiefOfStaffOverview,
  ChiefOfStaffSessionDigest,
  ChiefOfStaffWatermark
} from '../../../shared/bots/chief-of-staff-types'
import { dispatchCosDelegation, reconcileCosDelegations } from './chief-of-staff-delegation'
import {
  buildChiefOfStaffOverview,
  readChiefOfStaffConnectorUpdates
} from './chief-of-staff-overview'
import {
  clampCosLimit,
  COS_MAX_LIMIT,
  parseCosSince,
  resolveBotBySelector,
  sanitizeActivityEvent,
  sanitizeApproval,
  sanitizeAutomationFailure,
  sanitizeItem,
  sanitizeSession
} from './chief-of-staff-sanitizers'
import {
  ChiefOfStaffAuthorizationError,
  ChiefOfStaffValidationError,
  type ChiefOfStaffServiceDeps
} from './chief-of-staff-service-types'

export {
  ChiefOfStaffAuthorizationError,
  ChiefOfStaffValidationError,
  type ChiefOfStaffConnectorProvider,
  type ChiefOfStaffMailDispatchResult,
  type ChiefOfStaffServiceDeps,
  type RawActivityEventSnapshot,
  type RawAutomationFailureSnapshot,
  type RawBotItemSnapshot,
  type RawSessionSnapshot,
  type RawWorkerSnapshot
} from './chief-of-staff-service-types'

export class ChiefOfStaffService {
  private readonly now: () => number

  constructor(private readonly deps: ChiefOfStaffServiceDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  private authorize(
    botId: string,
    trustContext: ChiefOfStaffTrustContext | null | undefined,
    scope: ChiefOfStaffScope
  ): Bot {
    const bot = this.deps.listBots().find((entry) => entry.id === botId) ?? null
    const decision = evaluateChiefOfStaffAuthorization({ bot, trustContext, scope })
    if (!decision.allowed) {
      throw new ChiefOfStaffAuthorizationError(decision.reason, scope)
    }
    return bot!
  }

  private canUseScope(
    bot: Bot,
    trustContext: ChiefOfStaffTrustContext,
    scope: ChiefOfStaffScope
  ): boolean {
    return evaluateChiefOfStaffAuthorization({ bot, trustContext, scope }).allowed
  }

  async getOverview(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    since?: number | string | null
    includeConnectorSync?: boolean
  }): Promise<ChiefOfStaffOverview> {
    const cosBot = this.authorize(input.botId, input.trustContext, 'bots')
    const generatedAt = this.now()
    return buildChiefOfStaffOverview({
      deps: this.deps,
      cosBot,
      generatedAt,
      since: input.since,
      includeConnectorSync: input.includeConnectorSync,
      scopeAccess: {
        bots: this.canUseScope(cosBot, input.trustContext, 'bots'),
        sessions: this.canUseScope(cosBot, input.trustContext, 'sessions'),
        activity: this.canUseScope(cosBot, input.trustContext, 'activity'),
        connectors: this.canUseScope(cosBot, input.trustContext, 'connectors'),
        delegate: this.canUseScope(cosBot, input.trustContext, 'delegate')
      },
      reconcileDelegations: (botId, botsById, items) =>
        reconcileCosDelegations({
          deps: this.deps,
          cosBotId: botId,
          botsById,
          items,
          now: generatedAt
        })
    })
  }

  async listAllBotItems(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    targetBot?: string
    status?: BotItemStatus
    since?: number | string | null
    limit?: number
  }): Promise<{ items: ChiefOfStaffItemDigest[]; total: number }> {
    this.authorize(input.botId, input.trustContext, 'bots')
    const allBots = this.deps.listBots()
    let botIds = allBots.map((bot) => bot.id)
    if (input.targetBot) {
      const target = resolveBotBySelector(allBots, input.targetBot)
      if (!target) {
        throw new ChiefOfStaffValidationError(`No bot matching "${input.targetBot}".`)
      }
      botIds = [target.id]
    }
    const since = parseCosSince(input.since)
    const limit = clampCosLimit(input.limit)
    const raw = await this.deps.listBotItems({
      botIds,
      statuses: input.status ? [input.status] : undefined,
      since,
      limit
    })
    const items = raw
      .filter((entry) => (since === null ? true : entry.updatedAt >= since))
      .slice(0, limit)
      .map(sanitizeItem)
    return { items, total: items.length }
  }

  async listRecentSessions(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    since?: number | string | null
    query?: string
    agent?: string
    limit?: number
  }): Promise<{ sessions: ChiefOfStaffSessionDigest[]; total: number }> {
    this.authorize(input.botId, input.trustContext, 'sessions')
    const since = parseCosSince(input.since)
    const limit = clampCosLimit(input.limit)
    const raw = await this.deps.listSessions({
      since,
      query: input.query?.trim() || undefined,
      agent: input.agent?.trim() || undefined,
      limit
    })
    const sessions = raw
      .filter((entry) => (since === null ? true : entry.updatedAt >= since))
      .slice(0, limit)
      .map(sanitizeSession)
    return { sessions, total: sessions.length }
  }

  async listActivity(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    since?: number | string | null
    limit?: number
  }): Promise<{
    events: ChiefOfStaffActivityEvent[]
    pendingApprovals: ChiefOfStaffApprovalDigest[]
    failedAutomations: ChiefOfStaffAutomationFailureDigest[]
  }> {
    this.authorize(input.botId, input.trustContext, 'activity')
    const since = parseCosSince(input.since)
    const limit = clampCosLimit(input.limit)
    const botsById = new Map(this.deps.listBots().map((bot) => [bot.id, bot]))
    const [rawEvents, rawFailures] = await Promise.all([
      this.deps.listActivityEvents({ since, limit }),
      this.deps.listFailedAutomations({ since, limit })
    ])
    const pendingApprovals = this.deps.connectors
      .listPendingApprovals()
      .filter((approval) => (since === null ? true : approval.createdAt >= since))
      .slice(0, limit)
      .map((approval) => sanitizeApproval(approval, botsById))
    return {
      events: rawEvents
        .filter((event) => (since === null ? true : event.createdAt >= since))
        .slice(0, limit)
        .map(sanitizeActivityEvent),
      pendingApprovals,
      failedAutomations: rawFailures
        .filter((failure) => (since === null ? true : failure.failedAt >= since))
        .slice(0, limit)
        .map(sanitizeAutomationFailure)
    }
  }

  async getConnectorUpdates(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    since?: number | string | null
    provider?: string
    sync?: boolean
    limit?: number
  }): Promise<{
    providers: ChiefOfStaffConnectorStatus[]
    updates: ChiefOfStaffConnectorReceipt[]
    syncedProviders: string[]
    readOnly: true
  }> {
    this.authorize(input.botId, input.trustContext, 'connectors')
    return readChiefOfStaffConnectorUpdates({
      deps: this.deps,
      since: input.since,
      provider: input.provider,
      sync: input.sync,
      limit: clampCosLimit(input.limit)
    })
  }

  async delegate(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    toBot: string
    subject: string
    body: string
    type?: 'handoff' | 'question'
    chat?: string
    item?: string
  }): Promise<{ delegation: ChiefOfStaffDelegation }> {
    const cosBot = this.authorize(input.botId, input.trustContext, 'delegate')
    return dispatchCosDelegation({ ...input, deps: this.deps, cosBot, now: this.now() })
  }

  async listDelegations(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    status?: ChiefOfStaffDelegationStatus
    limit?: number
  }): Promise<{ delegations: ChiefOfStaffDelegation[] }> {
    const cosBot = this.authorize(input.botId, input.trustContext, 'delegate')
    const allBots = this.deps.listBots()
    const botsById = new Map(allBots.map((bot) => [bot.id, bot]))
    const rawItems = await this.deps.listBotItems({
      botIds: allBots.map((bot) => bot.id),
      limit: COS_MAX_LIMIT
    })
    reconcileCosDelegations({
      deps: this.deps,
      cosBotId: cosBot.id,
      botsById,
      items: rawItems,
      now: this.now()
    })
    return {
      delegations: this.deps.store.listDelegations({
        cosBotId: cosBot.id,
        status: input.status,
        limit: clampCosLimit(input.limit)
      })
    }
  }

  getWatermark(input: { botId: string; trustContext: ChiefOfStaffTrustContext }): {
    watermark: ChiefOfStaffWatermark | null
  } {
    const cosBot = this.authorize(input.botId, input.trustContext, 'bots')
    return { watermark: this.deps.store.getWatermark(cosBot.id) }
  }

  advanceWatermark(input: {
    botId: string
    trustContext: ChiefOfStaffTrustContext
    seenKeys?: readonly string[]
    at?: number
  }): { watermark: ChiefOfStaffWatermark } {
    const cosBot = this.authorize(input.botId, input.trustContext, 'bots')
    return {
      watermark: this.deps.store.advanceWatermark({
        botId: cosBot.id,
        seenKeys: input.seenKeys,
        at: input.at ?? this.now()
      })
    }
  }
}

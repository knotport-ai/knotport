import { getAutomationRunLastRunAt } from '../../../shared/automations/history/automation-run'
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { searchSessionService } from '../../ai-vault-search/session-search-service-registry'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type {
  RawActivityEventSnapshot,
  RawAutomationFailureSnapshot,
  RawSessionSnapshot
} from './chief-of-staff-service-types'

function classifySessionSource(
  workspaceId: string,
  bots: readonly Bot[]
): { sourceKind: RawSessionSnapshot['sourceKind']; sourceName: string; botId?: string } {
  const matchedBot = bots.find((bot) => folderWorkspaceKey(bot.folderWorkspaceId) === workspaceId)
  if (matchedBot) {
    return { sourceKind: 'bot', sourceName: matchedBot.name, botId: matchedBot.id }
  }
  if (workspaceId.startsWith('person:') || workspaceId.startsWith('dm:')) {
    return { sourceKind: 'person', sourceName: workspaceId }
  }
  if (workspaceId.startsWith('group:') || workspaceId.includes('bot-group')) {
    return { sourceKind: 'group', sourceName: workspaceId }
  }
  return { sourceKind: 'workspace', sourceName: workspaceId }
}

export async function readRuntimeCosSessions(
  runtime: KnotportRuntimeService,
  params: { since?: number | null; query?: string; agent?: string; limit: number }
): Promise<RawSessionSnapshot[]> {
  await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  const bots = runtime.bots.list()
  const recordStore = readAgentSessionRecordStore()
  const sessions: RawSessionSnapshot[] = []
  const seenIds = new Set<string>()
  const { since, query, agent, limit } = params

  if (query) {
    try {
      const searchResult = await searchSessionService(
        { query, limit, ...(agent ? { agents: [agent] } : {}) },
        'runtime',
        undefined,
        { redact: true }
      )
      const hits = searchResult.kind === 'results' ? searchResult.hits : []
      for (const hit of hits) {
        const id = hit.sessionId
        if (!id || seenIds.has(id)) {
          continue
        }
        const tsString = hit.updatedAt ?? hit.evidence?.timestamp
        const updatedAt = tsString ? Date.parse(tsString) || Date.now() : Date.now()
        if (since !== undefined && since !== null && updatedAt < since) {
          continue
        }
        seenIds.add(id)
        sessions.push({
          sessionId: id,
          title: hit.title || hit.cwd || id,
          sourceKind: 'external',
          sourceName: hit.cwd || hit.agent || 'session',
          agent: hit.agent ?? null,
          lastAsked: hit.evidence?.snippet ?? null,
          lastReply: null,
          updatedAt
        })
      }
    } catch {
      // Search index may be disabled or unavailable; fall through to structured records.
    }
  }

  if (recordStore) {
    const records = recordStore
      .listRecords()
      .filter((record) => {
        if (seenIds.has(record.sessionId)) {
          return false
        }
        if (agent && record.provider !== agent) {
          return false
        }
        const updatedAt = record.lastTurn?.at ?? record.updatedAt
        if (since !== undefined && since !== null && updatedAt < since) {
          return false
        }
        if (query) {
          const needle = query.toLowerCase()
          const hay = [
            record.conversationName,
            record.lastTurn?.prompt,
            record.lastTurn?.reply,
            record.location.workspaceId
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          if (!hay.includes(needle)) {
            return false
          }
        }
        return true
      })
      .sort((a, b) => (b.lastTurn?.at ?? b.updatedAt) - (a.lastTurn?.at ?? a.updatedAt))

    for (const record of records) {
      if (sessions.length >= limit) {
        break
      }
      seenIds.add(record.sessionId)
      const source = classifySessionSource(record.location.workspaceId, bots)
      sessions.push({
        sessionId: record.sessionId,
        title: record.conversationName ?? record.lastTurn?.prompt ?? record.sessionId,
        sourceKind: source.sourceKind,
        sourceName: source.sourceName,
        ...(source.botId ? { botId: source.botId } : {}),
        agent: record.provider ?? null,
        lastAsked: record.lastTurn?.prompt ?? null,
        lastReply: record.lastTurn?.reply ?? null,
        updatedAt: record.lastTurn?.at ?? record.updatedAt
      })
    }
  }

  return sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)
}

export function readRuntimeCosActivityEvents(
  runtime: KnotportRuntimeService,
  params: { since?: number | null; limit: number }
): RawActivityEventSnapshot[] {
  const bots = runtime.bots.list()
  const events: RawActivityEventSnapshot[] = []
  const automations = runtime.listAutomationsForScope().automations
  const runsByAutomation = runtime.listAutomationRunsByAutomation(
    automations.map((automation) => automation.id)
  )
  const botByWorkspace = new Map<string, Bot>(
    bots.map((bot) => [folderWorkspaceKey(bot.folderWorkspaceId), bot])
  )
  for (const automation of automations) {
    const runs = runsByAutomation.get(automation.id) ?? []
    const bot = automation.workspaceId ? botByWorkspace.get(automation.workspaceId) : undefined
    for (const run of runs.slice(0, 5)) {
      const ts = getAutomationRunLastRunAt(run)
      if (params.since !== undefined && params.since !== null && ts < params.since) {
        continue
      }
      const isFailed = run.status === 'dispatch_failed' || Boolean(run.error)
      events.push({
        id: `run:${run.id}`,
        kind: isFailed ? 'automation_failure' : 'bot_activity',
        title: automation.name,
        summary: isFailed ? (run.error ?? 'Automation run failed') : `Automation run ${run.status}`,
        source: bot?.name ?? automation.workspaceId ?? 'automation',
        createdAt: ts
      })
    }
  }
  return events.sort((a, b) => b.createdAt - a.createdAt).slice(0, params.limit)
}

export function readRuntimeCosFailedAutomations(
  runtime: KnotportRuntimeService,
  params: { since?: number | null; limit: number }
): RawAutomationFailureSnapshot[] {
  const bots = runtime.bots.list()
  const botByWorkspace = new Map<string, Bot>(
    bots.map((bot) => [folderWorkspaceKey(bot.folderWorkspaceId), bot])
  )
  const automations = runtime.listAutomationsForScope().automations
  const runsByAutomation = runtime.listAutomationRunsByAutomation(
    automations.map((automation) => automation.id)
  )
  const failures: RawAutomationFailureSnapshot[] = []
  for (const automation of automations) {
    const runs = runsByAutomation.get(automation.id) ?? []
    const bot = automation.workspaceId ? botByWorkspace.get(automation.workspaceId) : undefined
    for (const run of runs) {
      if (run.status !== 'dispatch_failed' && !run.error) {
        continue
      }
      const failedAt = getAutomationRunLastRunAt(run)
      if (params.since !== undefined && params.since !== null && failedAt < params.since) {
        continue
      }
      failures.push({
        runId: run.id,
        automationId: automation.id,
        automationName: automation.name,
        botName: bot?.name ?? null,
        error: run.error ?? 'Automation run failed',
        failedAt
      })
    }
  }
  return failures.sort((a, b) => b.failedAt - a.failedAt).slice(0, params.limit)
}

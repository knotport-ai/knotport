// Local SQLite access event recording and zero-filled analytics aggregation
// for offline and LAN-only Knotport Network resources.
import { randomUUID } from 'node:crypto'
import type {
  AccessActorKind,
  AccessEventKind,
  ResourceAnalytics,
  ResourceAnalyticsDailyBucket,
  ResourceAnalyticsEventItem
} from '../../shared/ucp/ucp-wire'
import type SyncDatabase from '../sqlite/sync-database'

type EventRow = {
  event_id: string
  event_kind: AccessEventKind
  actor_kind: AccessActorKind
  visitor_hash: string
  referrer_domain: string | null
  created_at: string
}

export function recordLocalResourceAccessEvent(
  db: SyncDatabase,
  input: {
    resourceId: string
    eventKind: AccessEventKind
    actorKind?: AccessActorKind
    visitorHash?: string
    referrerDomain?: string | null
    now?: Date
  }
): void {
  const createdAt = (input.now ?? new Date()).toISOString()
  db.prepare(
    `INSERT INTO local_resource_access_events (
      event_id, resource_id, event_kind, actor_kind, visitor_hash, referrer_domain, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `evt_${randomUUID()}`,
    input.resourceId,
    input.eventKind,
    input.actorKind ?? 'human',
    input.visitorHash ?? 'local-node',
    input.referrerDomain ?? null,
    createdAt
  )
}

export function countLocalResourceViews(db: SyncDatabase, resourceId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM local_resource_access_events
       WHERE resource_id = ? AND event_kind IN ('view', 'domain_hit')`
    )
    .get(resourceId) as { cnt: number } | undefined
  return Number(row?.cnt ?? 0)
}

export function queryLocalResourceAnalytics(
  db: SyncDatabase,
  resourceId: string,
  days: 7 | 14 | 30 = 7,
  now: Date = new Date()
): ResourceAnalytics {
  const utcToday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  )
  const startUtc = new Date(utcToday.getTime() - (days - 1) * 86_400_000)
  const windowStartIso = startUtc.toISOString()
  const cutoff24hIso = new Date(now.getTime() - 86_400_000).toISOString()

  const windowRows = db
    .prepare(
      `SELECT event_id, event_kind, actor_kind, visitor_hash, referrer_domain, created_at
       FROM local_resource_access_events
       WHERE resource_id = ? AND created_at >= ?
       ORDER BY created_at DESC`
    )
    .all(resourceId, windowStartIso) as EventRow[]

  let totalViews = 0
  let searchAppearances = 0
  let domainHits = 0
  let agentCalls = 0
  let humanViews = 0
  let botViews = 0
  let anonymousViews = 0
  let last24hViews = 0
  const visitors = new Set<string>()
  const dailyMap = new Map<string, { views: number; search: number; invocations: number }>()

  for (const row of windowRows) {
    visitors.add(row.visitor_hash)
    const dayKey = row.created_at.slice(0, 10)
    const bucket = dailyMap.get(dayKey) ?? { views: 0, search: 0, invocations: 0 }
    if (row.event_kind === 'view' || row.event_kind === 'domain_hit') {
      totalViews += 1
      bucket.views += 1
      if (row.created_at >= cutoff24hIso) {
        last24hViews += 1
      }
      if (row.event_kind === 'domain_hit') {
        domainHits += 1
      }
    } else if (row.event_kind === 'discover') {
      searchAppearances += 1
      bucket.search += 1
    } else if (row.event_kind === 'invoke') {
      agentCalls += 1
      bucket.invocations += 1
    }
    if (row.event_kind !== 'discover') {
      if (row.actor_kind === 'human') {
        humanViews += 1
      } else if (row.actor_kind === 'bot') {
        botViews += 1
      } else {
        anonymousViews += 1
      }
    }
    dailyMap.set(dayKey, bucket)
  }

  const daily: ResourceAnalyticsDailyBucket[] = []
  for (let i = 0; i < days; i += 1) {
    const dateStr = new Date(startUtc.getTime() + i * 86_400_000).toISOString().slice(0, 10)
    const bucket = dailyMap.get(dateStr) ?? { views: 0, search: 0, invocations: 0 }
    daily.push({
      date: dateStr,
      views: bucket.views,
      search_appearances: bucket.search,
      invocations: bucket.invocations
    })
  }

  const recentRows = db
    .prepare(
      `SELECT event_id, event_kind, actor_kind, referrer_domain, created_at
       FROM local_resource_access_events
       WHERE resource_id = ?
       ORDER BY created_at DESC
       LIMIT 15`
    )
    .all(resourceId) as Omit<EventRow, 'visitor_hash'>[]

  const recentEvents: ResourceAnalyticsEventItem[] = recentRows.map((row) => ({
    id: row.event_id,
    event_kind: row.event_kind,
    actor_kind: row.actor_kind,
    referrer_domain: row.referrer_domain,
    created_at: row.created_at
  }))

  return {
    resource_id: resourceId,
    days,
    summary: {
      total_views: totalViews,
      unique_visitors: visitors.size,
      search_appearances: searchAppearances,
      domain_hits: domainHits,
      agent_calls: agentCalls,
      human_views: humanViews,
      bot_views: botViews,
      anonymous_views: anonymousViews,
      last_24h_views: last24hViews
    },
    daily,
    recent_events: recentEvents
  }
}

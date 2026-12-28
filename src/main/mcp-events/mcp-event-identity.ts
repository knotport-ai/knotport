// Stable ids for sources and subscriptions, so the same request finds its saved cursor after a restart.
import { createHash } from 'node:crypto'
import type { McpEventSourceKey } from './mcp-event-types'

/** JSON with sorted keys: the same arguments in another order are the same subscription. */
export function canonicalEventArguments(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : entry
  )
}

function digestOf(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export function mcpEventSourceId(key: McpEventSourceKey): string {
  return digestOf(['source', key.kind, key.serverId, key.principalKey])
}

export function mcpEventSubscriptionId(
  source: { sourceId: string; principalKey: string },
  eventName: string,
  args: Record<string, unknown>
): string {
  return digestOf([
    'subscription',
    source.sourceId,
    source.principalKey,
    eventName,
    canonicalEventArguments(args)
  ])
}

/** What a consumer deduplicates by: the same event reaches it under the same key after any restart. */
export function mcpEventKey(
  sourceId: string,
  row: { kind: 'event' | 'gap'; eventId: string | null; rowId: number }
): string {
  return row.kind === 'event' && row.eventId !== null
    ? `mcp:${sourceId}:${row.eventId}`
    : `mcp:${sourceId}:gap:${row.rowId}`
}

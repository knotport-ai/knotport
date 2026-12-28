// Cuts what a server sends to what the inbox keeps, before any of it goes to the worker or the file.
import { createHash } from 'node:crypto'
import { boundedJson } from './mcp-event-bounded-json'
import type { McpEventOccurrence } from './mcp-event-types'

export const MCP_EVENT_SIZES = {
  /** An event with data over either of these keeps its id and time, not its data. */
  dataBytes: 64 * 1024,
  /** Far deeper data could not be passed between threads at all. */
  dataDepth: 128,
  eventIdLength: 256,
  cursorBytes: 4 * 1024
} as const

export type SentMcpEvent = { eventId: string; timestamp: string; data: Record<string, unknown> }

/** @param serverNow The time by the server's own clock, which may not be this computer's. */
export function mcpEventOccurrenceOf(sent: SentMcpEvent, serverNow: number): McpEventOccurrence {
  const occurredAt = Date.parse(sent.timestamp)
  return {
    eventId: boundedEventId(sent.eventId),
    occurredAt: Number.isFinite(occurredAt) ? occurredAt : null,
    ageMs: Number.isFinite(occurredAt) ? Math.max(0, serverNow - occurredAt) : 0,
    dataJson: boundedJson(sent.data, {
      bytes: MCP_EVENT_SIZES.dataBytes,
      depth: MCP_EVENT_SIZES.dataDepth
    })
  }
}

/** A long id is kept as its digest, which still tells a repeat from a new event. */
function boundedEventId(eventId: string): string {
  return eventId.length <= MCP_EVENT_SIZES.eventIdLength
    ? eventId
    : `sha256:${createHash('sha256').update(eventId).digest('hex')}`
}

/** A cursor too long to keep is dropped, since a shortened one means nothing to its server: the next
 *  connection then starts from now, with a gap. */
export function keptCursor(cursor: string | null): string | null {
  return cursor !== null && Buffer.byteLength(cursor) > MCP_EVENT_SIZES.cursorBytes ? null : cursor
}

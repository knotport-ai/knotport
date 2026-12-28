// What a consumer asks the inbox for, and what it gets.
import type { McpEventConsumer } from './mcp-event-consumers'
import type { McpEventDeliveryMode, McpEventSourceRef } from './mcp-event-types'

export type McpEventAcquire = McpEventConsumer & {
  /** As `usePrincipal` or `sources` gave it in this run. */
  source: McpEventSourceRef
  eventName: string
  arguments?: Record<string, unknown>
  /** Events older than this are not handed over and show as a gap. Absent takes them all. */
  maxAgeMs?: number
  /** Fixes the way events are fetched, such as poll where many subscriptions would each hold a
   *  connection. Absent takes what the server prefers. */
  delivery?: McpEventDeliveryMode
}

export type McpEventLease = {
  subId: string
  /** Gives up the consumer's place too: acquired again later, it starts from then. Quitting and
   *  signing out are not a release. */
  release: () => Promise<void>
}

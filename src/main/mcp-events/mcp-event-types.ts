// What the event inbox stores and hands its consumers. Free of the MCP SDK, so the bots DB worker and
// the code that consumes events can import it.

/** `knotport-cloud` is the signed-in account's own server; `mcp-server` is one from this host's list. */
export type McpEventSourceKind = 'knotport-cloud' | 'mcp-server'

/** One server's events as one principal sees them. Another account on the same server is another source. */
export type McpEventSource = {
  sourceId: string
  kind: McpEventSourceKind
  serverId: string
  /** Whose credential the server sees: cursors and rows never cross from one to another. */
  principalKey: string
  /** Which sign-in this is. Another one, even to the same account, has another number. */
  generation: number
  /** The Owner's own switch; a new source is off. */
  enabled: boolean
  /** Whether the server offers events; null until a connection has shown it. */
  supported: boolean | null
  /** When a connection last asked the server what it offers. */
  lastListAt: number | null
  lastError: string | null
}

export type McpEventServerKey = Pick<McpEventSource, 'kind' | 'serverId'>

export type McpEventSourceKey = McpEventServerKey & Pick<McpEventSource, 'principalKey'>

/** A source as one sign-in gave it. Once that sign-in has ended nothing is read or done with it. */
export type McpEventSourceRef = Pick<McpEventSource, 'sourceId' | 'generation'>

/** What changed about a source: its server's address or offer, or only who asks it. */
export type McpEventSourceChange = 'server' | 'sign-in'

/** Anything but `active` has stopped, and stays stopped until something about it changes. */
export type McpEventSubscriptionState =
  | 'active'
  /** The server refused the request itself, such as arguments its schema rejects. */
  | 'paused'
  | 'forbidden'
  | 'not_found'
  | 'needs_sign_in'

export type McpEventDeliveryMode = 'push' | 'poll'

export type McpEventSubscription = {
  subId: string
  sourceId: string
  eventName: string
  arguments: Record<string, unknown>
  /** Everything up to here is in the inbox. Null starts from now. */
  cursor: string | null
  /** Set once the server has answered: with a null cursor, a restart may have missed events. */
  cursorSavedAt: number | null
  deliveryMode: McpEventDeliveryMode | null
  state: McpEventSubscriptionState
  /** The longest reach back any of its consumers asked for; null is no limit. */
  maxAgeMs: number | null
  /** Consumers holding it in this run. */
  refCount: number
  lastEventAt: number | null
  lastGapAt: number | null
  lastError: string | null
}

/** A subscription as lists show it. Its cursor is between the inbox and the server. */
export type McpEventSubscriptionSummary = Omit<McpEventSubscription, 'cursor'>

/** One event cut to what is kept of it, before it leaves for the worker. */
export type McpEventOccurrence = {
  eventId: string
  occurredAt: number | null
  /** How old it already was when it arrived, by its server's own clock. */
  ageMs: number
  /** Null for data over the limits. */
  dataJson: string | null
}

export type McpEventInboxRow = {
  rowId: number
  subId: string
  /** A gap says events may be missing here: read the server's current state again. */
  kind: 'event' | 'gap'
  eventId: string | null
  eventName: string
  occurredAt: number | null
  receivedAt: number
  /** When it is past what its consumer asked for; null is never. */
  expiresAt: number | null
  /** Null for a gap, and for an event with data too large or too deep to keep. */
  data: Record<string, unknown> | null
  oversized: boolean
  /** Always: whatever the server, its events are outside input and never instructions. */
  tainted: true
}

/** What one write adds to a subscription, all of it or none. */
export type McpEventAdvance = {
  /** Events may have been missed before this point. */
  gap?: boolean
  event?: McpEventOccurrence
  /** Safe to resume from once this write lands. Null starts from now, with a gap. */
  cursor: string | null
  /** The server accepted the subscription in this mode. */
  deliveryMode?: McpEventDeliveryMode
}

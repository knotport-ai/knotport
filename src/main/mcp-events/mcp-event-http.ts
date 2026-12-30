// The HTTP under one source's MCP client. The client retries anything it takes for a network failure,
// and knows nothing of Retry-After or of a credential that can be fetched again, so those are settled
// here before it sees a response. Every request passes here, so here is also where a sign-in that has
// ended, another server and an endless answer are stopped.
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import type { McpEventConnection } from './mcp-event-connection'
import { isNoMcpServerStatus, LET_GO, McpEventError, OFFERS_NO_EVENTS } from './mcp-event-failure'
import { boundedResponse, type McpEventAsked } from './mcp-event-response-limit'
import type { McpEventSourceLimits } from './mcp-event-source-limits'

const FORBIDDEN_CODE = -32_024
const DEFAULT_THROTTLE_MS = 30_000
/** A longer wait is taken for a mistake; a real one is never cut short. */
const MAX_THROTTLE_MS = 24 * 60 * 60 * 1000
/** Failures in a row after which the address itself is asked for again. */
const UNREACHABLE_AFTER = 3
/** Only the source's own connection says who this is. */
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization']

type FetchInput = Parameters<typeof globalThis.fetch>[0]
type FetchInit = Parameters<typeof globalThis.fetch>[1]

export type McpEventHttpDeps = {
  connection: McpEventConnection
  /** Kept over the source's connections. */
  limits: McpEventSourceLimits
  /** Aborted once the connection is let go, as by a sign-out: from then on nothing is sent. */
  signal: AbortSignal
  /** Asks for the credential again; rejects when there is none for this principal. */
  refresh: () => Promise<McpEventConnection>
  /** Nothing answered several times running: the address may have moved, as a local relay's port does. */
  onUnreachable: () => void
  /** The server that offered events is no longer at its address. */
  onGone: () => void
  now: () => number
}

/** Milliseconds a 429 or 503 asks for, as seconds or a date. */
export function retryAfterMsOf(header: string | null, now: number): number | null {
  if (!header) {
    return null
  }
  const seconds = Number(header)
  const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now
  return Number.isFinite(wait) && wait > 0 ? Math.min(wait, MAX_THROTTLE_MS) : null
}

/** The client sends each message as text; a notification among them has no id. */
function askedIn(input: FetchInput, init: FetchInit): McpEventAsked {
  const httpMethod = init?.method ?? (input instanceof Request ? input.method : 'GET')
  const nothing = { takesStream: httpMethod === 'GET', eventsRequestId: null }
  if (typeof init?.body !== 'string') {
    return nothing
  }
  const message: unknown = JSON.parse(init.body)
  if (!message || typeof message !== 'object' || !('method' in message) || !('id' in message)) {
    return nothing
  }
  const { method, id } = message
  if (typeof method !== 'string' || (typeof id !== 'string' && typeof id !== 'number')) {
    return nothing
  }
  return { takesStream: true, eventsRequestId: method.startsWith('events/') ? id : null }
}

export class McpEventHttp {
  private connection: McpEventConnection
  private refreshing: Promise<McpEventConnection> | null = null
  private unanswered = 0
  /** The server's clock ahead of this one, as its last answer showed. */
  private clockAheadMs = 0

  constructor(private readonly deps: McpEventHttpDeps) {
    this.connection = deps.connection
  }

  get serverNow(): number {
    return this.deps.now() + this.clockAheadMs
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const used = this.connection
    let response = await this.send(used, input, init)
    if (response.status === 401) {
      await cancelUnreadResponseBody(response)
      this.requireHeld()
      // Requests refused together share one refresh; a second refusal reaches the client as it is.
      const fresh = this.connection === used ? await this.refreshed() : this.connection
      response = await this.send(fresh, input, init)
    }
    if (response.status === 429) {
      await cancelUnreadResponseBody(response)
      const wait = retryAfterMsOf(response.headers.get('retry-after'), this.deps.now())
      this.deps.limits.leaveAloneFor(wait ?? DEFAULT_THROTTLE_MS)
      throw throttled(this.deps.limits.waitMs)
    }
    const asked = askedIn(input, init)
    if (isNoMcpServerStatus(response.status) && asked.eventsRequestId !== null) {
      await cancelUnreadResponseBody(response)
      // The client would ask for ever, and each of its subscriptions by itself.
      this.deps.onGone()
      throw new McpEventError(OFFERS_NO_EVENTS)
    }
    if (response.status === 403 && asked.eventsRequestId !== null) {
      await cancelUnreadResponseBody(response)
      // The client would retry a bare 403 for ever; as the protocol's own refusal it stops.
      return Response.json({
        jsonrpc: '2.0',
        id: asked.eventsRequestId,
        error: { code: FORBIDDEN_CODE, message: 'The server refused access (HTTP 403).' }
      })
    }
    return boundedResponse(response, asked)
  }

  private async refreshed(): Promise<McpEventConnection> {
    this.refreshing ??= this.deps.refresh().finally(() => {
      this.refreshing = null
    })
    this.connection = await this.refreshing
    return this.connection
  }

  private requireHeld(): void {
    if (this.deps.signal.aborted) {
      throw new McpEventError(LET_GO)
    }
  }

  /** The checks and the request are one step: nothing can change between them. */
  private async send(
    connection: McpEventConnection,
    input: FetchInput,
    init: FetchInit
  ): Promise<Response> {
    this.requireHeld()
    const wait = this.deps.limits.waitMs
    if (wait !== undefined) {
      throw throttled(wait)
    }
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.origin !== new URL(connection.url).origin) {
      // Also where a redirect the client follows ends up.
      throw new McpEventError({
        kind: 'transient',
        message: 'The server sent this on to another address, which is not followed.'
      })
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}))
    for (const name of CREDENTIAL_HEADERS) {
      headers.delete(name)
    }
    for (const [name, value] of Object.entries(connection.headers)) {
      headers.set(name, value)
    }
    try {
      const send = connection.fetch ?? globalThis.fetch
      const response = await send(input, { ...init, headers, redirect: 'manual' })
      this.unanswered = 0
      const servedAt = Date.parse(response.headers.get('date') ?? '')
      this.clockAheadMs = Number.isFinite(servedAt) ? servedAt - this.deps.now() : 0
      return response
    } catch (error) {
      this.unanswered += init?.signal?.aborted ? 0 : 1
      if (this.unanswered >= UNREACHABLE_AFTER) {
        this.unanswered = 0
        this.deps.onUnreachable()
      }
      throw error
    }
  }
}

function throttled(retryAfterMs: number | undefined): McpEventError {
  return new McpEventError({
    kind: 'transient',
    message: 'The server asked to be tried again later (HTTP 429).',
    ...(retryAfterMs === undefined ? {} : { retryAfterMs })
  })
}

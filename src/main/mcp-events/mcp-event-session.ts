// One MCP client connected to one source, and the only place the v2 MCP SDK is used. It negotiates the
// protocol revision itself, so an older server connects too and is then found to offer no events.
import {
  Client,
  InsufficientScopeError,
  ProtocolError,
  ProtocolErrorCode,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
  UnauthorizedError
} from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  EventsError,
  NoCompatibleDeliveryModeError,
  type EventSubscription
} from '@modelcontextprotocol/client/ext/events'
import type { McpEventConnection, McpEventConnectionResolver } from './mcp-event-connection'
import {
  isNoMcpServerStatus,
  LET_GO,
  McpEventError,
  mcpEventFailureOf,
  OFFERS_NO_EVENTS,
  type McpEventFailure
} from './mcp-event-failure'
import { McpEventHttp } from './mcp-event-http'
import { mcpEventOccurrenceOf } from './mcp-event-occurrence'
import type { McpEventSourceLimits } from './mcp-event-source-limits'
import { unlessAborted } from './mcp-event-timing'
import type { McpEventDeliveryMode, McpEventOccurrence, McpEventSource } from './mcp-event-types'

/** The server allows only so many subscriptions: try again, but not soon. */
const RESOURCE_EXHAUSTED_RETRY_MS = 60_000

export type McpEventSessionDeps = {
  source: McpEventSource
  resolve: McpEventConnectionResolver
  limits: McpEventSourceLimits
  /** Aborted when the connection is let go: a credential still being fetched is then not used. */
  signal: AbortSignal
  clientVersion: string
  /** The shortest wait between two polls, whatever the server recommends. */
  pollIntervalFloorMs: number
  now: () => number
}

export type McpEventSubscribe = {
  name: string
  arguments: Record<string, unknown>
  cursor: string | null
  maxAgeMs: number | null
  delivery?: McpEventDeliveryMode
  onGap: () => void
}

export type McpEventStream = {
  /** Safe to save: it covers only events the caller has finished with, which asking for the next one
   *  says. It also moves while nothing arrives. */
  readonly cursor: string | null
  readonly deliveryMode: McpEventDeliveryMode
  /** Null once cancelled; rejects with a McpEventError when the subscription ends. */
  next: () => Promise<McpEventOccurrence | null>
  cancel: () => Promise<void>
}

/** Rejects with the failure the inbox acts on, whatever the SDK threw. */
export type OpenMcpEventSession = (deps: McpEventSessionDeps) => Promise<McpEventSession>

export class McpEventSession {
  private readonly events: EventsClientExtension
  private readonly client: Client
  private readonly http: McpEventHttp
  private ended: McpEventFailure | null = null

  private constructor(
    private readonly deps: McpEventSessionDeps,
    private readonly connection: McpEventConnection
  ) {
    this.events = new EventsClientExtension({ pollIntervalFloorMs: deps.pollIntervalFloorMs })
    this.client = new Client(
      { name: 'knotport', version: deps.clientVersion },
      { versionNegotiation: { mode: 'auto' }, extensions: [this.events] }
    )
    // Every failure that matters also ends a subscription or the connect; these are only repeats.
    this.client.onerror = () => undefined
    this.http = new McpEventHttp({
      connection,
      limits: deps.limits,
      signal: deps.signal,
      now: deps.now,
      refresh: () => this.refreshed(),
      onUnreachable: () => void this.end({ kind: 'closed', message: 'The server did not answer.' }),
      onGone: () => void this.end(OFFERS_NO_EVENTS)
    })
    // Ends what is under way too; the client has no signal of its own to take.
    deps.signal.addEventListener('abort', this.letGo, { once: true })
  }

  static async open(deps: McpEventSessionDeps): Promise<McpEventSession> {
    const session = new McpEventSession(deps, await connectionFor(deps, 'open'))
    await session.connect()
    return session
  }

  get closed(): boolean {
    return this.ended !== null || this.client.transport === undefined
  }

  async subscribe(options: McpEventSubscribe): Promise<McpEventStream> {
    let subscription: EventSubscription
    try {
      subscription = await this.events.subscribe({
        name: options.name,
        arguments: options.arguments,
        cursor: options.cursor,
        ...(options.maxAgeMs === null ? {} : { maxAgeMs: options.maxAgeMs }),
        ...(options.delivery ? { delivery: options.delivery } : {}),
        onGap: () => options.onGap()
      })
    } catch (error) {
      throw this.errorOf(error)
    }
    const iterator = subscription[Symbol.asyncIterator]()
    return {
      get cursor() {
        return subscription.cursor
      },
      deliveryMode: subscription.deliveryMode === 'push' ? 'push' : 'poll',
      next: async () => {
        try {
          const step = await iterator.next()
          return step.done ? null : mcpEventOccurrenceOf(step.value, this.http.serverNow)
        } catch (error) {
          throw this.errorOf(error)
        }
      },
      cancel: () => subscription.cancel()
    }
  }

  private async connect(): Promise<void> {
    const transport = new StreamableHTTPClientTransport(new URL(this.connection.url), {
      fetch: this.http.fetch,
      // Credentials are set in `fetch`; this makes a 401 that outlived a refresh end the subscription.
      authProvider: { token: async () => undefined }
    })
    try {
      await this.client.connect(transport)
      if (!this.events.supported) {
        await transport.terminateSession().catch(() => undefined)
        throw new McpEventError(OFFERS_NO_EVENTS)
      }
    } catch (error) {
      const failure =
        error instanceof SdkHttpError && isNoMcpServerStatus(error.status) && !this.ended
          ? new McpEventError(OFFERS_NO_EVENTS)
          : this.errorOf(error)
      await this.close()
      throw failure
    }
  }

  close(): Promise<void> {
    return this.end(LET_GO)
  }

  private readonly letGo = (): void => void this.close()

  /** Ends every subscription on this connection for one reason. */
  private async end(failure: McpEventFailure): Promise<void> {
    this.ended ??= failure
    this.deps.signal.removeEventListener('abort', this.letGo)
    await this.client.close().catch(() => undefined)
  }

  private async refreshed(): Promise<McpEventConnection> {
    try {
      const fresh = await connectionFor(this.deps, 'refresh')
      if (fresh.url !== this.connection.url) {
        throw new McpEventError({ kind: 'closed', message: 'The server’s address changed.' })
      }
      this.deps.limits.forgetRefreshes()
      return fresh
    } catch (error) {
      const failure = this.refreshFailureOf(error)
      // The SDK would take a rejected request for a network failure and refresh again with each try.
      void this.end(failure)
      throw new McpEventError(failure)
    }
  }

  /** The server answered, so this is not its network: what failed is whatever holds the sign-in. */
  private refreshFailureOf(error: unknown): McpEventFailure {
    const failure = mcpEventFailureOf(error)
    if (failure.kind !== 'transient' || this.deps.signal.aborted) {
      return failure
    }
    return this.deps.limits.mayRefreshAgain()
      ? { kind: 'refresh_failed', message: 'The sign-in could not be renewed just now.' }
      : { kind: 'needs_sign_in', message: 'The sign-in could not be renewed.' }
  }

  private errorOf(error: unknown): McpEventError {
    return new McpEventError(this.ended ?? failureFromSdk(error, this.deps.limits.waitMs))
  }
}

async function connectionFor(
  deps: McpEventSessionDeps,
  reason: 'open' | 'refresh'
): Promise<McpEventConnection> {
  if (deps.signal.aborted) {
    // Asking alone can renew a session, which must not happen once its sign-out has begun.
    throw new McpEventError(LET_GO)
  }
  const connection = await unlessAborted(
    deps.resolve(deps.source, reason, deps.signal),
    deps.signal
  )
  // Another account signed in on the same server must not feed this one's inbox.
  if (!connection || connection.principalKey !== deps.source.principalKey) {
    throw new McpEventError({ kind: 'needs_sign_in', message: 'Not signed in to this server.' })
  }
  return connection
}

/** A failure raised under the SDK, which wraps it as the cause of its own. */
function ownFailureIn(error: unknown): McpEventFailure | null {
  let current = error
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current instanceof McpEventError) {
      return current.failure
    }
    current = current.cause
  }
  return null
}

function failureFromEvents(error: EventsError): McpEventFailure {
  const { kind, message } = error
  switch (kind) {
    case 'forbidden':
      return { kind: 'forbidden', message }
    case 'notFound':
      return { kind: 'not_found', message }
    case 'resourceExhausted':
      return { kind: 'transient', message, retryAfterMs: RESOURCE_EXHAUSTED_RETRY_MS }
    case 'invalidParams':
      return dataReasonOf(error) === 'cursor_invalid'
        ? { kind: 'cursor_invalid', message }
        : { kind: 'paused', message }
    case 'unsupported':
    case 'callbackEndpointError':
      return { kind: 'paused', message }
  }
}

function dataReasonOf(error: ProtocolError): unknown {
  const { data } = error
  return data && typeof data === 'object' && 'reason' in data ? data.reason : undefined
}

function failureFromHttp(error: SdkHttpError): McpEventFailure | null {
  switch (error.status) {
    case 401:
      return { kind: 'needs_sign_in', message: error.message }
    case 403:
      return { kind: 'forbidden', message: error.message }
    default:
      return null
  }
}

function failureFromSdk(error: unknown, retryAfterMs: number | undefined): McpEventFailure {
  const own = ownFailureIn(error)
  if (own) {
    return own
  }
  if (error instanceof EventsError) {
    return failureFromEvents(error)
  }
  if (error instanceof UnauthorizedError) {
    return { kind: 'needs_sign_in', message: 'The server refused the sign-in.' }
  }
  if (error instanceof InsufficientScopeError) {
    return { kind: 'forbidden', message: error.message }
  }
  if (error instanceof NoCompatibleDeliveryModeError) {
    return { kind: 'paused', message: error.message }
  }
  if (error instanceof ProtocolError && error.code === ProtocolErrorCode.MethodNotFound) {
    return { kind: 'unsupported', message: error.message }
  }
  if (error instanceof SdkHttpError) {
    const failure = failureFromHttp(error)
    if (failure) {
      return failure
    }
  }
  if (error instanceof SdkError) {
    if (error.code === SdkErrorCode.CapabilityNotSupported) {
      return { kind: 'unsupported', message: error.message }
    }
    if (error.code === SdkErrorCode.ConnectionClosed || error.code === SdkErrorCode.NotConnected) {
      return { kind: 'closed', message: error.message }
    }
  }
  return {
    ...mcpEventFailureOf(error),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs })
  }
}

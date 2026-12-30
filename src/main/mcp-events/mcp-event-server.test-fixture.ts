// A loopback MCP server speaking the 2026-07-28 revision's Events extension over Streamable HTTP:
// discovery, events/list, events/poll and events/stream, with one event log per account.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

const PROTOCOL = '2026-07-28'
const EVENTS_EXTENSION = 'io.modelcontextprotocol/events'
const SUBSCRIPTION_ID = 'io.modelcontextprotocol/subscriptionId'

type LoggedEvent = { seq: number; eventId: string; at: number; data: Record<string, unknown> }

type AccountLog = { events: LoggedEvent[]; head: number; oldest: number }

export type ReceivedRequest = {
  method: string
  params: Record<string, unknown>
  account: string | null
  at: number
}

type Reply = { status: number; headers?: Record<string, string>; body?: unknown }

export type RpcFailure = { code: number; message: string; data?: Record<string, unknown> }

type OpenStream = { account: string; response: ServerResponse; id: unknown; seq: number }

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)) : {}
}

export class EventServer {
  readonly requests: ReceivedRequest[] = []
  /** The accounts behind each accepted token. */
  readonly tokens = new Map([['token-a', 'account-a']])
  delivery: ('push' | 'poll')[] = ['poll']
  eventNames = ['knotport.test.changed']
  offersEvents = true
  /** Only knows revisions from before discovery. */
  legacy = false
  /** What else is served on this address, by path; these requests are recorded under theirs. */
  readonly routes = new Map<string, (body: Record<string, unknown>) => Reply>()
  /** Answers a request in the server's place. */
  intercept: ((request: ReceivedRequest) => Reply | RpcFailure | null) | null = null
  nextPollMs = 10
  heartbeatMs = 40
  /** Added to every cursor it gives, for one that is too long. */
  cursorPad = ''
  /** Heartbeats sent so far, to every open stream each time. */
  beats = 0
  private readonly logs = new Map<string, AccountLog>()
  private readonly streams = new Set<OpenStream>()
  private readonly server: Server
  private readonly heartbeat: ReturnType<typeof setInterval>

  private constructor() {
    this.server = createServer((request, response) => void this.answer(request, response))
    this.heartbeat = setInterval(() => this.beat(), 15)
  }

  static async start(): Promise<EventServer> {
    const fixture = new EventServer()
    await fixture.listen(0)
    return fixture
  }

  listen(port: number): Promise<void> {
    return new Promise((resolve) => this.server.listen(port, '127.0.0.1', resolve))
  }

  get url(): string {
    const address = this.server.address()
    if (!address || typeof address === 'string') {
      throw new Error('The event server is not listening.')
    }
    return `http://127.0.0.1:${address.port}/mcp`
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeat)
    await this.disconnect()
  }

  /** Stops listening and drops every connection, as a crashed server would. */
  disconnect(): Promise<void> {
    this.streams.clear()
    this.server.closeAllConnections()
    return new Promise((resolve) => this.server.close(() => resolve()))
  }

  emit(eventId: string, options: { account?: string; ageMs?: number; data?: object } = {}): void {
    const log = this.log(options.account ?? 'account-a')
    log.head += 1
    log.events.push({
      seq: log.head,
      eventId,
      at: Date.now() - (options.ageMs ?? 0),
      data: objectOf(options.data ?? { id: eventId })
    })
    this.pushNew()
  }

  /** Something the subscription does not match: the cursor moves and nothing is delivered. */
  moveOn(account = 'account-a'): void {
    this.log(account).head += 1
  }

  /** Forgets everything before now, so an older cursor is truncated. */
  forgetHistory(account = 'account-a'): void {
    const log = this.log(account)
    log.events = []
    log.oldest = log.head
  }

  cursorOf(seq: number, account = 'account-a'): string {
    return `cursor:${account}:${seq}${this.cursorPad && `:${this.cursorPad}`}`
  }

  get openStreams(): number {
    return this.streams.size
  }

  count(method: string): number {
    return this.requests.filter((request) => request.method === method).length
  }

  /** Ends the open streams with a server error, as `notifications/events/terminated` does. */
  terminate(error: RpcFailure): void {
    for (const stream of this.streams) {
      this.frame(stream, 'notifications/events/terminated', { error })
      stream.response.end()
    }
    this.streams.clear()
  }

  private log(account: string): AccountLog {
    let log = this.logs.get(account)
    if (!log) {
      log = { events: [], head: 0, oldest: 0 }
      this.logs.set(account, log)
    }
    return log
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.from(chunk))
    }
    const message = objectOf(chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {})
    const token = request.headers.authorization?.replace('Bearer ', '') ?? ''
    const path = request.url ?? ''
    const route = this.routes.get(path)
    const named = typeof message.method === 'string' ? message.method : (request.method ?? '')
    const received: ReceivedRequest = {
      method: route ? path : named,
      params: objectOf(message.params),
      account: this.tokens.get(token) ?? null,
      at: Date.now()
    }
    this.requests.push(received)
    const intercepted = route?.(message) ?? this.intercept?.(received) ?? null
    if (intercepted && 'status' in intercepted) {
      response.writeHead(intercepted.status, intercepted.headers)
      response.end(intercepted.body === undefined ? '' : JSON.stringify(intercepted.body))
      return
    }
    if (!received.account) {
      response.writeHead(401, { 'www-authenticate': 'Bearer' }).end()
      return
    }
    if (message.id === undefined) {
      response.writeHead(202).end()
      return
    }
    if (intercepted) {
      this.fail(response, message.id, intercepted)
      return
    }
    this.handle(received, received.account, message.id, response)
  }

  private handle(
    { method, params }: ReceivedRequest,
    account: string,
    id: unknown,
    response: ServerResponse
  ): void {
    if (this.legacy) {
      if (method === 'initialize') {
        this.succeed(response, id, {
          protocolVersion: '2025-11-25',
          capabilities: { tools: {} },
          serverInfo: { name: 'older', version: '1.0.0' }
        })
        return
      }
      this.fail(response, id, { code: -32_601, message: 'Method not found' })
      return
    }
    switch (method) {
      case 'server/discover':
        this.succeed(response, id, {
          supportedVersions: [PROTOCOL],
          capabilities: this.offersEvents ? { extensions: { [EVENTS_EXTENSION]: {} } } : {},
          ttlMs: 0,
          cacheScope: 'private'
        })
        return
      case 'events/list':
        this.succeed(response, id, {
          events: this.eventNames.map((name) => ({
            name,
            delivery: this.delivery,
            inputSchema: { type: 'object' },
            payloadSchema: { type: 'object' }
          }))
        })
        return
      case 'events/poll':
      case 'events/stream': {
        const start = this.startOf(params, account)
        if ('code' in start) {
          this.fail(response, id, start)
          return
        }
        if (method === 'events/stream') {
          this.stream(response, id, account, start)
          return
        }
        this.succeed(response, id, {
          events: this.eventsAfter(account, start.seq).map((event) => this.occurrence(event)),
          cursor: this.cursorOf(this.log(account).head, account),
          truncated: start.truncated,
          hasMore: false,
          nextPollMs: this.nextPollMs
        })
        return
      }
      default:
        this.fail(response, id, { code: -32_601, message: `Method not found: ${method}` })
    }
  }

  /** Where a request's cursor and maxAgeMs start delivery, or why they cannot. */
  private startOf(
    params: Record<string, unknown>,
    account: string
  ): { seq: number; truncated: boolean } | RpcFailure {
    if (typeof params.name !== 'string' || !this.eventNames.includes(params.name)) {
      return { code: -32_023, message: 'Event type not found', data: { kind: 'event' } }
    }
    const log = this.log(account)
    if (typeof params.cursor !== 'string') {
      return { seq: log.head, truncated: false }
    }
    const [, owner, position] = params.cursor.split(':')
    if (owner !== account || !position || Number(position) > log.head) {
      return {
        code: -32_602,
        message: 'The cursor is not valid here',
        data: { reason: 'cursor_invalid' }
      }
    }
    const asked = Number(position)
    const { maxAgeMs } = params
    const floor = typeof maxAgeMs === 'number' ? Date.now() - maxAgeMs : 0
    const tooOld = this.eventsAfter(account, asked).findLast((event) => event.at < floor)
    const seq = Math.max(asked, log.oldest, tooOld?.seq ?? 0)
    return { seq, truncated: seq > asked }
  }

  private eventsAfter(account: string, seq: number): LoggedEvent[] {
    return this.log(account).events.filter((event) => event.seq > seq)
  }

  private occurrence(event: LoggedEvent): Record<string, unknown> {
    return {
      eventId: event.eventId,
      name: this.eventNames[0],
      timestamp: new Date(event.at).toISOString(),
      data: event.data
    }
  }

  private stream(
    response: ServerResponse,
    id: unknown,
    account: string,
    start: { seq: number; truncated: boolean }
  ): void {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const stream: OpenStream = { account, response, id, seq: start.seq }
    this.streams.add(stream)
    response.on('close', () => this.streams.delete(stream))
    this.frame(stream, 'notifications/events/active', {
      cursor: this.cursorOf(start.seq, account),
      truncated: start.truncated,
      heartbeatMs: this.heartbeatMs
    })
    this.pushNew()
  }

  private pushNew(): void {
    for (const stream of this.streams) {
      for (const event of this.eventsAfter(stream.account, stream.seq)) {
        stream.seq = event.seq
        this.frame(stream, 'notifications/events/event', {
          ...this.occurrence(event),
          cursor: this.cursorOf(event.seq, stream.account)
        })
      }
    }
  }

  private beat(): void {
    this.beats += 1
    for (const stream of this.streams) {
      stream.seq = this.log(stream.account).head
      this.frame(stream, 'notifications/events/heartbeat', {
        cursor: this.cursorOf(stream.seq, stream.account)
      })
    }
  }

  private frame(stream: OpenStream, method: string, params: Record<string, unknown>): void {
    const message = {
      jsonrpc: '2.0',
      method,
      params: { ...params, _meta: { [SUBSCRIPTION_ID]: stream.id } }
    }
    stream.response.write(`data: ${JSON.stringify(message)}\n\n`)
  }

  private succeed(response: ServerResponse, id: unknown, result: Record<string, unknown>): void {
    this.reply(response, { jsonrpc: '2.0', id, result: { resultType: 'complete', ...result } })
  }

  private fail(response: ServerResponse, id: unknown, error: RpcFailure): void {
    this.reply(response, { jsonrpc: '2.0', id, error })
  }

  private reply(response: ServerResponse, body: Record<string, unknown>): void {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  }
}

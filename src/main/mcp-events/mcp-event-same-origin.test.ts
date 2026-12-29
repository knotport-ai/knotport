// Two servers on this computer: the source's own, which sends requests on, and one that must never
// hear from it.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { McpEventConnection } from './mcp-event-connection'
import { McpEventHttp } from './mcp-event-http'
import { McpEventSession } from './mcp-event-session'
import { McpEventSourceLimits } from './mcp-event-source-limits'
import type { McpEventSource } from './mcp-event-types'

const SECRET = 'a-secret-of-the-first-server'

const SOURCE: McpEventSource = {
  sourceId: 'source-1',
  kind: 'mcp-server',
  serverId: 'server-1',
  principalKey: 'account-a',
  generation: 1,
  enabled: true,
  supported: null,
  lastListAt: null,
  lastError: null
}

type Heard = { path: string; headers: IncomingHttpHeaders }

class Listener {
  readonly heard: Heard[] = []
  /** Where each path is sent on to, and how. */
  readonly redirects = new Map<string, { status: number; location: string }>()
  private readonly server: Server

  constructor() {
    this.server = createServer((request, response) => {
      const path = request.url ?? ''
      this.heard.push({ path, headers: request.headers })
      request.resume()
      const redirect = this.redirects.get(path)
      if (redirect) {
        response.writeHead(redirect.status, { location: redirect.location }).end()
      } else {
        response.writeHead(200, { 'content-type': 'application/json' }).end('{}')
      }
    })
  }

  start(): Promise<void> {
    return new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve))
  }

  at(path: string): string {
    const address = this.server.address()
    if (!address || typeof address === 'string') {
      throw new Error('The server is not listening.')
    }
    return `http://127.0.0.1:${address.port}${path}`
  }

  stop(): Promise<void> {
    this.server.closeAllConnections()
    return new Promise((resolve) => this.server.close(() => resolve()))
  }
}

describe('a request for one server', () => {
  let own: Listener
  let other: Listener

  beforeEach(async () => {
    own = new Listener()
    other = new Listener()
    await Promise.all([own.start(), other.start()])
  })

  afterEach(async () => {
    await Promise.all([own.stop(), other.stop()])
  })

  function connection(): McpEventConnection {
    return {
      url: own.at('/mcp'),
      headers: { authorization: `Bearer ${SECRET}`, 'x-api-key': SECRET },
      principalKey: 'account-a'
    }
  }

  function http(): McpEventHttp {
    return new McpEventHttp({
      connection: connection(),
      limits: new McpEventSourceLimits(Date.now),
      signal: new AbortController().signal,
      refresh: () => Promise.reject(new Error('No refresh expected.')),
      onUnreachable: () => undefined,
      onGone: () => undefined,
      now: Date.now
    })
  }

  it.each([[307], [308]])('is not followed to another by the client on a %i', async (status) => {
    own.redirects.set('/mcp', { status, location: other.at('/mcp') })
    const opening = McpEventSession.open({
      source: SOURCE,
      resolve: () => Promise.resolve(connection()),
      limits: new McpEventSourceLimits(Date.now),
      signal: new AbortController().signal,
      clientVersion: '0.0.0-test',
      pollIntervalFloorMs: 5,
      now: Date.now
    })
    await expect(opening).rejects.toMatchObject({ failure: { kind: 'transient' } })
    expect(own.heard.length).toBeGreaterThan(0)
    expect(own.heard[0]?.headers).toMatchObject({
      authorization: `Bearer ${SECRET}`,
      'x-api-key': SECRET
    })
    expect(other.heard).toEqual([])
  })

  it.each([[301], [302], [303], [307], [308]])(
    'comes back unfollowed on a %i, whatever the caller asked for',
    async (status) => {
      own.redirects.set('/mcp', { status, location: other.at('/mcp') })
      const response = await http().fetch(own.at('/mcp'), { method: 'POST', redirect: 'follow' })
      expect(response.status).toBe(status)
      expect(response.headers.get('location')).toBe(other.at('/mcp'))
      expect(other.heard).toEqual([])
    }
  )

  it('is followed to another address of the same server by the client', async () => {
    own.redirects.set('/mcp', { status: 307, location: '/moved' })
    await McpEventSession.open({
      source: SOURCE,
      resolve: () => Promise.resolve(connection()),
      limits: new McpEventSourceLimits(Date.now),
      signal: new AbortController().signal,
      clientVersion: '0.0.0-test',
      pollIntervalFloorMs: 5,
      now: Date.now
    }).catch(() => undefined)
    expect(own.heard.find(({ path }) => path === '/moved')?.headers).toMatchObject({
      'x-api-key': SECRET
    })
  })

  it.each([
    ['no headers', undefined],
    ['its own authorization', { authorization: `Bearer ${SECRET}` }],
    ['a secret header of the server’s', { 'x-api-key': SECRET }]
  ])('never goes to another when it comes with %s', async (_name, headers) => {
    const { fetch } = http()
    const refused = { failure: { kind: 'transient' } }
    const url = other.at('/mcp')
    await expect(fetch(url, { method: 'POST', headers })).rejects.toMatchObject(refused)
    await expect(fetch(new URL(url), { headers })).rejects.toMatchObject(refused)
    await expect(fetch(new Request(url, { headers }))).rejects.toMatchObject(refused)
    // The same host by another name or scheme is another server.
    const renamed = new URL(own.at('/mcp'))
    renamed.hostname = 'localhost'
    await expect(fetch(renamed, { headers })).rejects.toMatchObject(refused)
    expect(other.heard).toEqual([])
    expect(own.heard).toEqual([])
  })
})

// What the inbox relies on from the MCP client it is pinned to: when a cursor is safe to save.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpEventConnection, McpEventConnectionResolver } from './mcp-event-connection'
import { EVENT_NAME, eventually } from './mcp-event-inbox.test-fixture'
import { EventServer } from './mcp-event-server.test-fixture'
import { McpEventSession } from './mcp-event-session'
import { McpEventSourceLimits, REFRESH_TRIES } from './mcp-event-source-limits'
import type { McpEventSource } from './mcp-event-types'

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

describe('a session with one server', () => {
  let server: EventServer
  let session: McpEventSession | null = null

  beforeEach(async () => {
    server = await EventServer.start()
  })

  afterEach(async () => {
    await session?.close()
    await server.close()
  })

  function signedIn(): McpEventConnection {
    return {
      url: server.url,
      headers: { authorization: 'Bearer token-a' },
      principalKey: 'account-a'
    }
  }

  async function connected(
    resolve: McpEventConnectionResolver = () => Promise.resolve(signedIn()),
    limits = new McpEventSourceLimits(Date.now),
    signal = new AbortController().signal
  ): Promise<McpEventSession> {
    session = await McpEventSession.open({
      source: SOURCE,
      resolve,
      limits,
      signal,
      clientVersion: '0.0.0-test',
      pollIntervalFloorMs: 5,
      now: Date.now
    })
    return session
  }

  it('asks for no credential once it was let go, which alone can renew a session', async () => {
    const resolve = vi.fn(() => Promise.resolve(signedIn()))
    await expect(connected(resolve, undefined, AbortSignal.abort())).rejects.toMatchObject({
      failure: { kind: 'closed' }
    })
    expect(resolve).not.toHaveBeenCalled()
    expect(server.requests).toEqual([])
  })

  it.each([['poll'], ['push']] as const)(
    'moves its cursor on empty %s exchanges while nothing arrives',
    async (mode) => {
      server.delivery = [mode]
      const stream = await (
        await connected()
      ).subscribe({
        name: EVENT_NAME,
        arguments: {},
        cursor: null,
        maxAgeMs: null,
        onGap: () => undefined
      })
      expect(stream.deliveryMode).toBe(mode)
      expect(stream.cursor).toBe(server.cursorOf(0))
      const waiting = stream.next()
      server.moveOn()
      await eventually(() => expect(stream.cursor).toBe(server.cursorOf(1)))
      server.moveOn()
      await eventually(() => expect(stream.cursor).toBe(server.cursorOf(2)))
      await stream.cancel()
      expect(await waiting).toBeNull()
    }
  )

  it.each([['poll'], ['push']] as const)(
    'covers an event by %s in its cursor only once the next one is asked for',
    async (mode) => {
      server.delivery = [mode]
      const stream = await (
        await connected()
      ).subscribe({
        name: EVENT_NAME,
        arguments: {},
        cursor: null,
        maxAgeMs: null,
        onGap: () => undefined
      })
      server.emit('one')
      expect(await stream.next()).toMatchObject({ eventId: 'one' })
      // The server has been asked again since, and still the cursor waits for this event.
      const exchanges = (): number => (mode === 'poll' ? server.requests.length : server.beats)
      server.moveOn()
      const before = exchanges()
      await eventually(() => expect(exchanges()).toBeGreaterThan(before + 1))
      expect(stream.cursor).toBe(server.cursorOf(0))
      const next = stream.next()
      await eventually(() => expect(stream.cursor).toBe(server.cursorOf(2)))
      await stream.cancel()
      expect(await next).toBeNull()
    }
  )

  it('reports a gap before the events that came with it, so its cursor is not safe yet', async () => {
    server.emit('old', { ageMs: 3_600_000 })
    server.emit('recent')
    const gaps: (string | null)[] = []
    const stream = await (
      await connected()
    ).subscribe({
      name: EVENT_NAME,
      arguments: {},
      cursor: server.cursorOf(0),
      maxAgeMs: 60_000,
      onGap: () => gaps.push('gap')
    })
    expect(gaps).toEqual(['gap'])
    expect(stream.cursor).toBe(server.cursorOf(0))
    expect(await stream.next()).toMatchObject({ eventId: 'recent' })
    expect(stream.cursor).toBe(server.cursorOf(0))
  })

  it('connects with the pinned revision and no session of its own', async () => {
    await connected()
    expect(server.requests.map(({ method }) => method)).toEqual(['server/discover'])
  })

  it('tells a credential that could not be renewed from a server that could not be reached', async () => {
    const renew: McpEventConnectionResolver = (_source, reason) =>
      reason === 'open' ? Promise.resolve(signedIn()) : Promise.reject(new TypeError('no network'))
    const limits = new McpEventSourceLimits(Date.now)
    server.tokens.clear()
    // Each try is a connection of its own; the count is the source's.
    for (let tried = 1; tried < REFRESH_TRIES; tried += 1) {
      await expect(connected(renew, limits)).rejects.toMatchObject({
        failure: { kind: 'refresh_failed', message: 'The sign-in could not be renewed just now.' }
      })
    }
    await expect(connected(renew, limits)).rejects.toMatchObject({
      failure: { kind: 'needs_sign_in' }
    })
  })

  it('starts counting again once a credential was renewed', async () => {
    let renewable = false
    const renew: McpEventConnectionResolver = (_source, reason) =>
      reason === 'open' || renewable
        ? Promise.resolve(signedIn())
        : Promise.reject(new TypeError('no network'))
    const limits = new McpEventSourceLimits(Date.now)
    server.tokens.clear()
    const failure = async (): Promise<unknown> =>
      connected(renew, limits).then(
        () => null,
        (error: unknown) => error
      )
    for (let tried = 1; tried < REFRESH_TRIES; tried += 1) {
      await failure()
    }
    renewable = true
    // Renewed, and refused all the same.
    expect(await failure()).toMatchObject({ failure: { kind: 'needs_sign_in' } })
    renewable = false
    expect(await failure()).toMatchObject({ failure: { kind: 'refresh_failed' } })
  })
})

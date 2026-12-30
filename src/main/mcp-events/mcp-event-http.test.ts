import { describe, expect, it, vi } from 'vitest'
import { McpEventError } from './mcp-event-failure'
import { McpEventHttp, retryAfterMsOf, type McpEventHttpDeps } from './mcp-event-http'
import { MCP_EVENT_MESSAGE_BYTES } from './mcp-event-response-limit'
import { McpEventSourceLimits } from './mcp-event-source-limits'

const URL_A = 'https://events.example/mcp'

/** `fetch` is how every connection of it reaches the server. */
function http({
  fetch,
  refresh = () => Promise.reject(new Error('No refresh expected.')),
  ...deps
}: Partial<McpEventHttpDeps> & { fetch: typeof globalThis.fetch }): McpEventHttp {
  const now = deps.now ?? Date.now
  return new McpEventHttp({
    connection: { url: URL_A, headers: { authorization: 'Bearer one' }, principalKey: 'a', fetch },
    limits: new McpEventSourceLimits(now),
    signal: new AbortController().signal,
    refresh: async () => ({ ...(await refresh()), fetch }),
    onUnreachable: () => undefined,
    onGone: () => undefined,
    now,
    ...deps
  })
}

function throttledBy(seconds: number): Response {
  return new Response(null, { status: 429, headers: { 'retry-after': String(seconds) } })
}

/** An answer the test gives when it likes. */
function answerLater() {
  let answer = (_response: Response): void => undefined
  const response = new Promise<Response>((resolve) => {
    answer = resolve
  })
  return { response, answer: (given: Response) => answer(given) }
}

describe('McpEventHttp', () => {
  it('puts the source’s own credential in place of any the request came with', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('{}')))
    const { fetch: send } = http({ fetch })
    const others = { authorization: 'Bearer other', cookie: 'session=other', 'x-kept': 'yes' }
    await send(URL_A, { method: 'POST', headers: others })
    await send(new Request(URL_A, { headers: others }))
    for (const [, init] of fetch.mock.calls) {
      expect(Object.fromEntries(new Headers(init?.headers))).toMatchObject({
        authorization: 'Bearer one',
        'x-kept': 'yes'
      })
      expect(new Headers(init?.headers).has('cookie')).toBe(false)
      expect(init?.redirect).toBe('manual')
    }
  })

  it('sends nothing once its connection was let go', async () => {
    const letGo = new AbortController()
    const later = answerLater()
    const fetch = vi.fn<typeof globalThis.fetch>(() => later.response)
    const refresh = vi.fn(() =>
      Promise.resolve({ url: URL_A, headers: { authorization: 'Bearer two' }, principalKey: 'a' })
    )
    const { fetch: send } = http({ fetch, refresh, signal: letGo.signal })
    const refused = send(URL_A)
    letGo.abort()
    later.answer(new Response(null, { status: 401 }))
    await expect(refused).rejects.toMatchObject({ failure: { kind: 'closed' } })
    await expect(send(URL_A)).rejects.toMatchObject({ failure: { kind: 'closed' } })
    expect(fetch).toHaveBeenCalledTimes(1)
    // Nor is the session renewed for it.
    expect(refresh).not.toHaveBeenCalled()
  })

  it.each([[404], [405], [501]])(
    'takes a %i to an events request for a server that is gone, and to another for just that',
    async (status) => {
      const onGone = vi.fn()
      const fetch = vi.fn<typeof globalThis.fetch>(() =>
        Promise.resolve(new Response(null, { status }))
      )
      const { fetch: send } = http({ fetch, onGone })
      const post = (method: string) =>
        send(URL_A, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }) })
      // Such as the stream an older server may not have, or a session it does not end.
      expect((await send(URL_A)).status).toBe(status)
      expect((await send(URL_A, { method: 'DELETE' })).status).toBe(status)
      expect((await post('server/discover')).status).toBe(status)
      expect(onGone).not.toHaveBeenCalled()
      await expect(post('events/poll')).rejects.toMatchObject({ failure: { kind: 'unsupported' } })
      expect(onGone).toHaveBeenCalledTimes(1)
    }
  )

  it('refreshes once for requests refused together', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>((_input, init) =>
      Promise.resolve(
        new Response(null, {
          status: new Headers(init?.headers).get('authorization') === 'Bearer two' ? 200 : 401
        })
      )
    )
    const refresh = vi.fn(() =>
      Promise.resolve({ url: URL_A, headers: { authorization: 'Bearer two' }, principalKey: 'a' })
    )
    const { fetch: send } = http({ fetch, refresh })
    const responses = await Promise.all([send(URL_A), send(URL_A), send(URL_A)])
    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('holds every request back for as long as a 429 asks', async () => {
    let now = 1_000
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(throttledBy(30)))
    const throttled = http({ fetch, now: () => now })
    await expect(throttled.fetch(URL_A)).rejects.toMatchObject({
      failure: { kind: 'transient', retryAfterMs: 30_000 }
    })
    now += 29_000
    await expect(throttled.fetch(URL_A)).rejects.toBeInstanceOf(McpEventError)
    expect(fetch).toHaveBeenCalledTimes(1)
    now += 1_000
    await expect(throttled.fetch(URL_A)).rejects.toBeInstanceOf(McpEventError)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps to the latest of several deadlines, in whichever order they come', async () => {
    let now = 1_000
    const answers = [answerLater(), answerLater(), answerLater()]
    const fetch = vi.fn<typeof globalThis.fetch>(
      () => answers[fetch.mock.calls.length - 1]!.response
    )
    const limits = new McpEventSourceLimits(() => now)
    const { fetch: send } = http({ fetch, limits, now: () => now })
    const sent = answers.map(() => send(URL_A).catch((error: unknown) => error))
    answers[1]!.answer(throttledBy(60))
    answers[0]!.answer(throttledBy(2))
    answers[2]!.answer(new Response(null, { status: 429 }))
    // Each is told the one deadline there is.
    for (const error of await Promise.all(sent)) {
      expect(error).toMatchObject({ failure: { kind: 'transient' } })
    }
    now += 59_000
    await expect(send(URL_A)).rejects.toMatchObject({ failure: { retryAfterMs: 1_000 } })
    expect(fetch).toHaveBeenCalledTimes(3)
    // Another connection of the source keeps to it too.
    const next = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('{}')))
    const { fetch: sendNext } = http({ fetch: next, limits, now: () => now })
    await expect(sendNext(URL_A)).rejects.toMatchObject({ failure: { retryAfterMs: 1_000 } })
    now += 1_000
    expect((await sendNext(URL_A)).status).toBe(200)
  })

  it('does not repeat a refused request while the server asks to be left alone', async () => {
    const renewed = { url: URL_A, headers: { authorization: 'Bearer two' }, principalKey: 'a' }
    let renew = (): void => undefined
    const refresh = vi.fn(
      () =>
        new Promise<typeof renewed>((resolve) => {
          renew = () => resolve(renewed)
        })
    )
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        fetch.mock.calls.length === 1 ? new Response(null, { status: 401 }) : throttledBy(30)
      )
    )
    const { fetch: send } = http({ fetch, refresh, now: () => 1_000 })
    const refused = send(URL_A)
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled())
    await expect(send(URL_A)).rejects.toMatchObject({ failure: { retryAfterMs: 30_000 } })
    renew()
    await expect(refused).rejects.toMatchObject({
      failure: { kind: 'transient', retryAfterMs: 30_000 }
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('answers a 403 to an events request as the protocol’s own refusal, and leaves others', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(new Response(null, { status: 403 }))
    )
    const { fetch: send } = http({ fetch })
    const ask = (method: string): Promise<Response> =>
      send(URL_A, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 'x1', method }) })
    const refused = await ask('events/poll')
    expect(refused.status).toBe(200)
    expect(await refused.json()).toMatchObject({ id: 'x1', error: { code: -32_024 } })
    expect((await ask('server/discover')).status).toBe(403)
  })

  it.each([['application/json'], ['text/event-stream']])(
    'leaves a second 401 a 401, however much %s comes with it',
    async (type) => {
      const refused = (): Response =>
        new Response('x'.repeat(MCP_EVENT_MESSAGE_BYTES + 1), {
          status: 401,
          headers: { 'content-type': type }
        })
      const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(refused()))
      const refresh = vi.fn(() =>
        Promise.resolve({ url: URL_A, headers: { authorization: 'Bearer two' }, principalKey: 'a' })
      )
      const { fetch: send } = http({ fetch, refresh })
      const body = JSON.stringify({ jsonrpc: '2.0', id: 'x1', method: 'events/poll' })
      const response = await send(URL_A, { method: 'POST', body })
      expect(response.status).toBe(401)
      expect((await response.text()).length).toBeLessThan(100)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(refresh).toHaveBeenCalledTimes(1)
    }
  )

  it('limits a stream by message only where the client reads it so', async () => {
    const half = `data: ${'x'.repeat(MCP_EVENT_MESSAGE_BYTES / 2)}\n\n`
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        new Response(half.repeat(3), { headers: { 'content-type': 'text/event-stream' } })
      )
    )
    const { fetch: send } = http({ fetch })
    const post = (message: object): Promise<Response> =>
      send(URL_A, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', ...message }) })
    const readBytes = async (sent: Promise<Response>): Promise<number> =>
      (await (await sent).arrayBuffer()).byteLength
    expect(await readBytes(post({ id: 0, method: 'server/discover' }))).toBe(half.length * 3)
    expect(await readBytes(send(URL_A))).toBe(half.length * 3)
    const tooLarge = { failure: { kind: 'transient' } }
    await expect(post({ method: 'notifications/initialized' })).rejects.toMatchObject(tooLarge)
    await expect(send(URL_A, { method: 'DELETE' })).rejects.toMatchObject(tooLarge)
  })

  it('asks for the address again after three failures in a row, not for its own aborts', async () => {
    const onUnreachable = vi.fn()
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.reject(new TypeError('refused')))
    const { fetch: send } = http({ fetch, onUnreachable })
    for (let n = 0; n < 5; n += 1) {
      await send(URL_A, { signal: AbortSignal.abort() }).catch(() => undefined)
    }
    expect(onUnreachable).not.toHaveBeenCalled()
    for (let n = 0; n < 3; n += 1) {
      await send(URL_A).catch(() => undefined)
    }
    expect(onUnreachable).toHaveBeenCalledTimes(1)
  })
})

describe('retryAfterMsOf', () => {
  const now = Date.UTC(2026, 11, 28)

  it.each([
    ['30', 30_000],
    [new Date(now + 60_000).toUTCString(), 60_000],
    ['7200', 7_200_000],
    ['999999999', 86_400_000],
    ['0', null],
    ['-5', null],
    ['soon', null],
    [null, null]
  ])('reads %s as %s', (header, expected) => {
    expect(retryAfterMsOf(header, now)).toBe(expected)
  })
})

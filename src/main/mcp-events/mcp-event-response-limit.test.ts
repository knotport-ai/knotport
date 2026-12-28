import { describe, expect, it } from 'vitest'
import { boundedResponse } from './mcp-event-response-limit'

const LIMIT = 100
const POLL = { takesStream: true, eventsRequestId: 7 }
const OTHER_REQUEST = { takesStream: true, eventsRequestId: null }
const NOTIFICATION = { takesStream: false, eventsRequestId: null }
const REFUSED = { id: 7, error: { code: -32_602, data: { reason: 'cursor_invalid' } } }

/** A body that arrives in pieces, and says whether the rest of it was given up. */
function sent(type: string, pieces: readonly string[], status = 200) {
  const state = { cancelled: false, pulled: 0 }
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const piece = pieces[state.pulled]
      state.pulled += 1
      if (piece === undefined) {
        controller.close()
      } else {
        controller.enqueue(new TextEncoder().encode(piece))
      }
    },
    cancel: () => {
      state.cancelled = true
    }
  })
  const headers = { 'content-type': type, 'www-authenticate': 'Bearer scope="events"' }
  return { state, response: new Response(body, { status, headers }) }
}

describe('an answer’s size', () => {
  it('leaves a JSON answer within the limit as it is', async () => {
    const text = JSON.stringify({ text: 'x'.repeat(LIMIT - '{"text":""}'.length) })
    const { response } = sent('application/json', [text.slice(0, 40), text.slice(40)])
    const bounded = await boundedResponse(response, POLL, LIMIT)
    expect(bounded.status).toBe(200)
    expect(bounded.headers.get('content-type')).toBe('application/json')
    expect(await bounded.text()).toBe(text)
  })

  it('stops reading a JSON answer at the limit and refuses its cursor instead', async () => {
    const { response, state } = sent(
      'application/json',
      Array.from({ length: 1_000 }, () => 'x'.repeat(40))
    )
    const bounded = await boundedResponse(response, POLL, LIMIT)
    expect(await bounded.json()).toMatchObject(REFUSED)
    expect(state.cancelled).toBe(true)
    expect(state.pulled).toBeLessThan(10)
  })

  it('fails anything but an events request that is answered with too much', async () => {
    const { response } = sent('application/json', ['x'.repeat(LIMIT + 1)])
    await expect(boundedResponse(response, OTHER_REQUEST, LIMIT)).rejects.toMatchObject({
      failure: { kind: 'transient' }
    })
  })

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r']
  ])('counts a stream by message, however long it goes on, with %s', async (_name, end) => {
    const message = `event: message${end}data: ${'x'.repeat(60)}${end}${end}`
    // Split where a line ending, too, comes in two pieces.
    const text = message.repeat(50)
    const pieces = text.match(/[^]{1,37}/g) ?? []
    const { response } = sent('text/event-stream', pieces)
    expect(await (await boundedResponse(response, POLL, LIMIT)).text()).toBe(text)
  })

  it('ends a stream at a message over the limit, with a refusal the client can read', async () => {
    const small = 'data: {"ok":true}\n\n'
    const { response } = sent('text/event-stream', [small, 'data: ', 'x'.repeat(LIMIT), small])
    const text = await (await boundedResponse(response, POLL, LIMIT)).text()
    const messages = text.split('\n\n').filter(Boolean)
    expect(messages[0]).toBe('data: {"ok":true}')
    expect(JSON.parse(messages.at(-1)?.replace('data: ', '') ?? '')).toMatchObject(REFUSED)
    expect(text).not.toContain('x')
  })

  describe('when the client reads it whole, though it says it is a stream', () => {
    const message = `data: ${'x'.repeat(40)}\n\n`
    const endless = Array.from({ length: 1_000 }, () => message)

    it.each([
      ['a 202 to a request', 202, POLL],
      ['a refused sign-in', 401, POLL],
      ['a server error', 500, OTHER_REQUEST],
      ['a 202 to a notification', 202, NOTIFICATION]
    ])('is limited in all and keeps its status: %s', async (_name, status, asked) => {
      const { response, state } = sent('text/event-stream', endless, status)
      const bounded = await boundedResponse(response, asked, LIMIT)
      expect(bounded.status).toBe(status)
      expect(bounded.headers.get('www-authenticate')).toBe('Bearer scope="events"')
      expect(await bounded.text()).toBe('The answer from the server was too large to read.')
      expect(state.cancelled).toBe(true)
      expect(state.pulled).toBeLessThan(10)
    })

    it('is limited in all when nothing was asked that a stream could answer', async () => {
      const { response, state } = sent('text/event-stream', endless)
      await expect(boundedResponse(response, NOTIFICATION, LIMIT)).rejects.toMatchObject({
        failure: { kind: 'transient' }
      })
      expect(state.pulled).toBeLessThan(10)
    })

    it.each([
      ['application/json; note=text/event-stream'],
      ['text/event-stream, application/json'],
      ['text/event-streams']
    ])('is limited in all when its type is only like that of a stream: %s', async (type) => {
      const { response, state } = sent(type, endless)
      expect(await (await boundedResponse(response, POLL, LIMIT)).json()).toMatchObject(REFUSED)
      expect(state.pulled).toBeLessThan(10)
    })

    it('is as it was within the limit', async () => {
      const { response } = sent('text/event-stream', [message], 503)
      const bounded = await boundedResponse(response, POLL, LIMIT)
      expect(bounded.status).toBe(503)
      expect(bounded.headers.get('content-type')).toBe('text/event-stream')
      expect(await bounded.text()).toBe(message)
    })
  })

  it.each([['Text/Event-Stream'], ['text/event-stream; charset=utf-8']])(
    'takes %s for a stream',
    async (type) => {
      const message = `data: ${'x'.repeat(60)}\n\n`
      const { response } = sent(type, [message, message, message])
      const bounded = await boundedResponse(response, OTHER_REQUEST, LIMIT)
      expect(await bounded.text()).toBe(message.repeat(3))
    }
  )
})

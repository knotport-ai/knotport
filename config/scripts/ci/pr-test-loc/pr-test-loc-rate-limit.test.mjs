import { describe, expect, it } from 'vitest'
import {
  createRetryBudget,
  GitHubApiError,
  readChangedFilePages
} from './pr-test-loc-responses.mjs'
import { enqueue, steppedStream } from './pr-test-loc-stepped-stream.mjs'

const FILES = [{ filename: 'src/a.ts', additions: 3, deletions: 1 }]

function reply({ status = 200, headers = {}, body }) {
  return new Response(JSON.stringify(body ?? {}), {
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers
  })
}

function scripted(replies) {
  const calls = []
  return {
    calls,
    requestPage: async (page, init) => {
      calls.push({ page, signal: init.signal })
      const next = replies.shift()
      return typeof next === 'function' ? next(init) : reply(next)
    }
  }
}

const FAKE_START_MS = 1_000_000

// oversleepMs models a late wake: the timer fires after the requested wait.
function fakeClockBudget(windowMs, { oversleepMs = 0, ...options } = {}) {
  let now = FAKE_START_MS
  const sleeps = []
  const budget = createRetryBudget({
    windowMs,
    ...options,
    nowImpl: () => now,
    wallNowImpl: () => now,
    sleepImpl: async (ms) => {
      sleeps.push(ms)
      now += ms + oversleepMs
    }
  })
  return {
    budget,
    sleeps,
    advance: (ms) => {
      now += ms
    }
  }
}

// Settles only when the request's own abort signal fires; a missing signal fails fast instead of hanging.
function hangUntilAborted(init) {
  return new Promise((_resolve, reject) => {
    if (init?.signal == null) {
      reject(new Error('retry request had no abort signal'))
      return
    }
    const safety = setTimeout(() => reject(new Error('retry was not aborted in time')), 2_000)
    init.signal.addEventListener('abort', () => {
      clearTimeout(safety)
      reject(init.signal.reason)
    })
  })
}

async function listFailure(replyFields) {
  const { requestPage } = scripted([replyFields])
  return readChangedFilePages(requestPage, { budget: createRetryBudget({ windowMs: 0 }) }).then(
    () => undefined,
    (error) => error
  )
}

describe('GitHub throttle classification', () => {
  it.each([
    ['a bare 429', { status: 429 }, true],
    [
      '403 with an exhausted primary budget',
      { status: 403, headers: { 'x-ratelimit-remaining': '0' } },
      true
    ],
    ['403 with a numeric retry-after', { status: 403, headers: { 'retry-after': '30' } }, true],
    [
      '403 secondary-limit message',
      { status: 403, body: { message: 'You have exceeded a secondary rate limit.' } },
      true
    ],
    [
      '403 permission denial',
      {
        status: 403,
        headers: { 'x-ratelimit-remaining': '4000' },
        body: { message: 'Resource not accessible by integration' }
      },
      false
    ],
    [
      '403 with only a malformed retry-after',
      { status: 403, headers: { 'retry-after': 'soon' } },
      false
    ],
    [
      '403 primary-limit message',
      { status: 403, body: { message: 'API rate limit exceeded for installation.' } },
      true
    ],
    [
      '403 incidental rate-limit phrase',
      { status: 403, body: { message: 'Resource not accessible; see the rate limit docs' } },
      false
    ],
    [
      '403 non-JSON rate-limit text',
      () => new Response('API rate limit exceeded for installation.', { status: 403 }),
      false
    ]
  ])('%s -> rateLimited=%s', async (_label, replyFields, rateLimited) => {
    const error = await listFailure(replyFields)
    expect(error).toBeInstanceOf(GitHubApiError)
    expect(error.rateLimited).toBe(rateLimited)
  })

  it('ignores invalid, negative and stale hints instead of retrying almost immediately', async () => {
    const { budget, sleeps } = fakeClockBudget(300_000)
    const { requestPage } = scripted([
      { status: 429, headers: { 'retry-after': '-5' } },
      { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' } },
      { body: FILES }
    ])
    await expect(readChangedFilePages(requestPage, { budget })).resolves.toEqual(FILES)
    expect(sleeps).toEqual([60_000, 60_000])

    const outOfRange = await listFailure({
      status: 429,
      headers: { 'x-ratelimit-reset': '99999999999999', 'retry-after': 'NaN' },
      body: { message: 'API rate limit exceeded\n::error::forged' }
    })
    expect(outOfRange.rateLimited).toBe(true)
    expect(outOfRange.message).toContain('reset=n/a')
    expect(outOfRange.message).not.toMatch(/\n|::error/)
  })

  it('spends one shared wait budget across file pages and fails fast once a wait no longer fits', async () => {
    const { budget, sleeps } = fakeClockBudget(60_000)
    const next = (page) => ({ link: `<https://example.test/next?page=${page}>; rel="next"` })
    const { requestPage, calls } = scripted([
      { body: FILES, headers: next(2) },
      { status: 403, headers: { 'retry-after': '40' } },
      { body: FILES, headers: next(3) },
      { status: 403, headers: { 'retry-after': '40' } }
    ])
    const error = await readChangedFilePages(requestPage, { budget }).catch((caught) => caught)
    expect(error.rateLimited).toBe(true)
    expect(sleeps).toEqual([40_000])
    expect(calls).toHaveLength(4)
  })

  it('waits for the later of retry-after and the primary reset', async () => {
    const resetIn = (ms) => String((FAKE_START_MS + ms) / 1000)
    for (const [retryAfter, resetMs, expected] of [
      ['5', 30_000, 30_000],
      ['50', 30_000, 50_000]
    ]) {
      const { budget, sleeps } = fakeClockBudget(300_000)
      const { requestPage } = scripted([
        {
          status: 403,
          headers: {
            'retry-after': retryAfter,
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': resetIn(resetMs)
          }
        },
        { body: FILES }
      ])
      await readChangedFilePages(requestPage, { budget })
      expect(sleeps).toEqual([expected])
    }
  })

  it('measures the primary reset wait after the error body is read', async () => {
    for (const [resetInMs, expectedWait] of [
      [50_000, 47_000],
      [2_000, 0]
    ]) {
      const clock = fakeClockBudget(60_000)
      const reset = String((FAKE_START_MS + resetInMs) / 1000)
      const slowBody = steppedStream([
        (controller) => {
          clock.advance(3_000)
          controller.close()
        }
      ])
      const throttled = new Response(slowBody.stream, {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }
      })
      const { requestPage } = scripted([() => throttled, { body: FILES }])
      await readChangedFilePages(requestPage, { budget: clock.budget })
      expect(clock.sleeps).toEqual([expectedWait])
    }
  })

  it('does not classify a complete JSON prefix whose EOF arrives after the read deadline', async () => {
    const rateLimitJson = '{"message":"API rate limit exceeded for installation."}'
    for (const [advanceMs, expected] of [
      [0, { rateLimited: true, unclassified: false }],
      [10_000, { rateLimited: false, unclassified: true }]
    ]) {
      const clock = fakeClockBudget(0)
      const body = steppedStream([
        enqueue(rateLimitJson),
        (controller) => {
          clock.advance(advanceMs)
          controller.close()
        }
      ])
      const { requestPage } = scripted([() => body.response])
      const error = await readChangedFilePages(requestPage, { budget: clock.budget }).catch(
        (caught) => caught
      )
      expect(error).toBeInstanceOf(GitHubApiError)
      expect(error).toMatchObject(expected)
      if (advanceMs > 0) {
        expect(error.message).toContain('error body read timed out')
      }
    }
  })

  it('bounds a started retry by the remaining window, not the full window', async () => {
    const { budget } = fakeClockBudget(3_000, { attemptReserveMs: 50, oversleepMs: 2_900 })
    const { requestPage, calls } = scripted([
      { status: 429, headers: { 'retry-after': '0' } },
      hangUntilAborted
    ])
    const started = performance.now()
    const error = await readChangedFilePages(requestPage, { budget }).catch((caught) => caught)
    expect(performance.now() - started).toBeLessThan(1_500)
    expect(calls[1].signal?.aborted).toBe(true)
    expect(error.message).toContain('shared retry window')
  })

  it('does not treat a rate-limit message in a truncated body as a throttle', async () => {
    const message = JSON.stringify({ message: 'API rate limit exceeded for installation.' })
    const oversized = `${message.slice(0, -1)}, "padding": "${'x'.repeat(20_000)}"}`
    const error = await listFailure(() => new Response(oversized, { status: 403 }))
    expect(error).toMatchObject({ rateLimited: false, unclassified: true })
    expect(error.message).toContain('error body truncated')
  })

  it('keeps the earlier result when a late wake leaves no room to start the retry', async () => {
    const read = fakeClockBudget(60_000, { oversleepMs: 15_000 })
    const readCalls = scripted([{ status: 403, headers: { 'retry-after': '40' } }, { body: FILES }])
    const throttled = await readChangedFilePages(readCalls.requestPage, {
      budget: read.budget
    }).catch((caught) => caught)
    expect(throttled).toMatchObject({ rateLimited: true, writeUncertain: false })
    expect(throttled.message).toContain('retry not started')
    expect(readCalls.calls).toHaveLength(1)
  })

  it('tells a retry transport failure apart from our deadline', async () => {
    const { budget } = fakeClockBudget(60_000)
    const { requestPage } = scripted([
      { status: 429, headers: { 'retry-after': '0' } },
      () => Promise.reject(new TypeError('fetch failed'))
    ])
    const error = await readChangedFilePages(requestPage, { budget }).catch((caught) => caught)
    expect(error).toMatchObject({ rateLimited: false })
    expect(error.message).toContain('retry request failed (fetch failed)')
    expect(error.message).not.toContain('shared retry window')
  })

  it('aborts a retry request that would outlast the shared window', async () => {
    const { budget } = fakeClockBudget(60, { attemptReserveMs: 10 })
    const { requestPage, calls } = scripted([
      { status: 429, headers: { 'retry-after': '0' } },
      hangUntilAborted
    ])
    const started = Date.now()
    const error = await readChangedFilePages(requestPage, { budget }).catch((caught) => caught)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(calls[0].signal).toBeUndefined()
    expect(calls[1].signal?.aborted).toBe(true)
    expect(error).toBeInstanceOf(GitHubApiError)
    expect(error).toMatchObject({ rateLimited: false })
    expect(error.message).toMatch(/shared retry window/)
  })
})

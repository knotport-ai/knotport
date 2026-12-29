import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TypedNegotiation } from '../../shared/network/network-grant-wire'
import {
  waitForNegotiation,
  type NegotiationWait,
  type NegotiationWaitOptions
} from './network-negotiation-wait'
import { UcpCloudRequestError } from './ucp-cloud-client'
import { UcpNotSignedInError } from './ucp-service'

const MINUTE = 60_000

function negotiation(version: number, state: TypedNegotiation['state']): TypedNegotiation {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a wait reads only the version and the state.
  return { negotiation_id: 'neg-1', version, state } as unknown as TypedNegotiation
}

class Changes {
  following = true
  readonly listeners = new Set<() => void>()

  onNetworkChanged = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  tell(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

describe('waiting for a negotiation', () => {
  let changes: Changes
  let signIn: AbortController
  const read = vi.fn<(signal: AbortSignal) => Promise<TypedNegotiation>>()

  /** A wait, with what it came to once it has. */
  function wait(options: Partial<NegotiationWaitOptions> = {}) {
    const seen: { answer?: NegotiationWait; error?: unknown } = {}
    void waitForNegotiation({
      read,
      signedIn: signIn.signal,
      changes,
      timeoutMs: 10 * MINUTE,
      ...options
    }).then(
      (answer) => (seen.answer = answer),
      (error: unknown) => (seen.error = error)
    )
    return seen
  }

  const settle = () => vi.advanceTimersByTimeAsync(0)

  /** The next read is answered only when this is called. */
  function slowRead(): (found: TypedNegotiation) => void {
    let answer: (found: TypedNegotiation) => void = () => {}
    read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    return (found) => answer(found)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    changes = new Changes()
    signIn = new AbortController()
    read.mockReset().mockResolvedValue(negotiation(3, 'awaiting_signoff'))
  })

  afterEach(() => {
    // Whatever a wait came to, nothing of it stays behind.
    expect(vi.getTimerCount()).toBe(0)
    expect(changes.listeners.size).toBe(0)
    vi.useRealTimers()
  })

  it('answers with the state the server gives once a change is told', async () => {
    const seen = wait()
    await settle()
    expect(seen).toEqual({})
    expect(read).toHaveBeenCalledTimes(1)
    read.mockResolvedValue(negotiation(4, 'grant_issued'))
    changes.tell()
    await settle()
    expect(seen).toEqual({
      answer: { negotiation: negotiation(4, 'grant_issued'), outcome: 'settled' }
    })
  })

  it('goes on waiting when the change told was about something else', async () => {
    const seen = wait()
    await settle()
    changes.tell()
    await settle()
    expect(read).toHaveBeenCalledTimes(2)
    expect(seen).toEqual({})
    read.mockResolvedValue(negotiation(4, 'negotiating'))
    changes.tell()
    await settle()
    expect(seen.answer?.outcome).toBe('changed')
  })

  it('answers at once when it is settled, or newer than the caller has', async () => {
    const newer = wait({ afterVersion: 2 })
    await settle()
    expect(newer.answer?.outcome).toBe('changed')
    read.mockResolvedValue(negotiation(3, 'declined'))
    const settled = wait({ afterVersion: 3 })
    await settle()
    expect(settled.answer?.outcome).toBe('settled')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('does not miss a change told while it was reading', async () => {
    const answer = slowRead()
    const seen = wait()
    await settle()
    read.mockResolvedValue(negotiation(4, 'grant_issued'))
    changes.tell()
    answer(negotiation(3, 'awaiting_signoff'))
    await settle()
    expect(seen.answer?.outcome).toBe('settled')
  })

  it('looks by itself now and then, more often while no change can be told, and once near the end', async () => {
    const told = wait({ timeoutMs: 2 * MINUTE })
    await vi.advanceTimersByTimeAsync(MINUTE - 1)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(MINUTE - 1)
    expect(read).toHaveBeenCalledTimes(3)
    expect(told).toEqual({})
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(3)
    expect(told.answer).toEqual({
      negotiation: negotiation(3, 'awaiting_signoff'),
      outcome: 'timeout'
    })

    read.mockClear()
    changes.following = false
    const untold = wait({ timeoutMs: MINUTE })
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(untold.answer?.outcome).toBe('timeout')
    expect(read).toHaveBeenCalledTimes(5)
  })

  /** Settled from then on, though nobody is told. */
  const settleUntold = (afterMs: number): void => {
    setTimeout(() => read.mockResolvedValue(negotiation(4, 'grant_issued')), afterMs)
  }

  it.each([
    ['a wait too short for that', 1_500],
    ['one hardly longer', 2_500]
  ])('still looks once more within %s', async (_name, timeoutMs) => {
    const seen = wait({ timeoutMs })
    settleUntold(500)
    await vi.advanceTimersByTimeAsync(501)
    expect(read).toHaveBeenCalledTimes(1)
    expect(seen).toEqual({})
    await vi.advanceTimersByTimeAsync(timeoutMs - 502)
    expect(read).toHaveBeenCalledTimes(2)
    expect(seen.answer).toEqual({
      negotiation: negotiation(4, 'grant_issued'),
      outcome: 'settled'
    })
  })

  it('still looks once more when the first look took nearly all the time', async () => {
    const answer = slowRead()
    const seen = wait({ timeoutMs: 5_000 })
    await vi.advanceTimersByTimeAsync(4_000)
    answer(negotiation(3, 'awaiting_signoff'))
    settleUntold(100)
    await vi.advanceTimersByTimeAsync(999)
    expect(read).toHaveBeenCalledTimes(2)
    expect(seen.answer?.outcome).toBe('settled')
  })

  it('looks a last time once, however it is answered, and again only when a change is told', async () => {
    const seen = wait({ timeoutMs: 1_500 })
    await vi.advanceTimersByTimeAsync(749)
    expect(read).toHaveBeenCalledTimes(1)
    read.mockRejectedValueOnce(new TypeError('fetch failed'))
    await vi.advanceTimersByTimeAsync(700)
    expect(read).toHaveBeenCalledTimes(2)
    changes.tell()
    await settle()
    expect(read).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(51)
    expect(read).toHaveBeenCalledTimes(3)
    expect(seen.answer?.outcome).toBe('timeout')
  })

  it('looks a last time also after a change told late was about something else', async () => {
    const seen = wait({ timeoutMs: 1_500 })
    await vi.advanceTimersByTimeAsync(600)
    changes.tell()
    settleUntold(100)
    await vi.advanceTimersByTimeAsync(899)
    expect(read).toHaveBeenCalledTimes(3)
    expect(seen.answer?.outcome).toBe('settled')
  })

  it('rides out a lost connection, and stops at a refusal', async () => {
    const seen = wait()
    await settle()
    read.mockRejectedValueOnce(new TypeError('fetch failed'))
    changes.tell()
    await settle()
    read.mockRejectedValueOnce(new UcpCloudRequestError(503, 'UNAVAILABLE', null, 'later'))
    changes.tell()
    await settle()
    expect(seen).toEqual({})
    const refused = new UcpCloudRequestError(404, 'NOT_FOUND', null, 'gone')
    read.mockRejectedValueOnce(refused)
    changes.tell()
    await settle()
    expect(seen).toEqual({ error: refused })
  })

  it('says so when the first look fails, rather than waiting on nothing', async () => {
    const lost = new TypeError('fetch failed')
    read.mockRejectedValueOnce(lost)
    const seen = wait()
    await settle()
    expect(seen).toEqual({ error: lost })
  })

  it('reads nothing when the sign-in it is for has already ended', async () => {
    signIn.abort()
    const seen = wait()
    await settle()
    expect(seen.error).toBeInstanceOf(UcpNotSignedInError)
    expect(read).not.toHaveBeenCalled()
  })

  it('ends with the sign-in it began with, and reads nothing more', async () => {
    const seen = wait()
    await settle()
    signIn.abort()
    changes.tell()
    await settle()
    expect(seen.error).toBeInstanceOf(UcpNotSignedInError)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('does not hand over what was read across a sign-out', async () => {
    const answer = slowRead()
    const seen = wait()
    await settle()
    signIn.abort()
    answer(negotiation(4, 'grant_issued'))
    await settle()
    expect(seen.answer).toBeUndefined()
    expect(seen.error).toBeInstanceOf(UcpNotSignedInError)
  })

  it('stops looking once the caller has gone', async () => {
    const caller = new AbortController()
    const seen = wait({ signal: caller.signal })
    await settle()
    caller.abort()
    await settle()
    expect(seen.answer?.outcome).toBe('timeout')
    expect(read).toHaveBeenCalledTimes(1)
  })

  it.each(['the time', 'the caller', 'the sign-in'] as const)(
    'stops a read the server does not answer as soon as %s is gone',
    async (gone) => {
      const caller = new AbortController()
      const seen = wait({ timeoutMs: 5_000, signal: caller.signal })
      await settle()
      const answer = slowRead()
      changes.tell()
      await settle()
      expect(read).toHaveBeenCalledTimes(2)
      const [asked] = read.mock.lastCall!
      await vi.advanceTimersByTimeAsync(4_999)
      expect(asked.aborted).toBe(false)
      expect(seen).toEqual({})

      if (gone === 'the time') {
        await vi.advanceTimersByTimeAsync(1)
      } else {
        const ending = gone === 'the caller' ? caller : signIn
        ending.abort()
        await settle()
      }
      expect(asked.aborted).toBe(true)
      if (gone === 'the sign-in') {
        expect(seen.error).toBeInstanceOf(UcpNotSignedInError)
      } else {
        // What it last knew, never the answer that comes too late.
        expect(seen.answer).toEqual({
          negotiation: negotiation(3, 'awaiting_signoff'),
          outcome: 'timeout'
        })
      }
      answer(negotiation(4, 'grant_issued'))
      await settle()
      expect(seen.answer?.outcome).not.toBe('settled')
      expect(read).toHaveBeenCalledTimes(2)
    }
  )

  it('says so when not even the first look was answered in time', async () => {
    slowRead()
    const seen = wait({ timeoutMs: 5_000 })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(seen.error).toEqual(new Error('Knotport Network did not answer in the time given.'))
    expect(read.mock.lastCall![0].aborted).toBe(true)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { McpEventReceiver } from './mcp-event-receiver'
import type { McpEventSession, McpEventStream, McpEventSubscribe } from './mcp-event-session'
import type { McpEventStoreRemote } from './mcp-event-store-ops'
import type { McpEventAdvance, McpEventOccurrence, McpEventSubscription } from './mcp-event-types'

const SUB: McpEventSubscription = {
  subId: 'sub-1',
  sourceId: 'source-1',
  eventName: 'knotport.test.changed',
  arguments: {},
  cursor: 'c0',
  cursorSavedAt: 1,
  deliveryMode: null,
  state: 'active',
  maxAgeMs: null,
  refCount: 1,
  lastEventAt: null,
  lastGapAt: null,
  lastError: null
}

function occurrence(eventId: string): McpEventOccurrence {
  return { eventId, occurredAt: 1, ageMs: 0, dataJson: '{}' }
}

/** A subscription whose events, gaps and cursor the test moves by hand. */
class HandStream implements McpEventStream {
  cursor: string | null = 'c0'
  readonly deliveryMode = 'poll'
  reportGap = (): void => undefined
  private waiting: ((event: McpEventOccurrence | null) => void) | null = null

  readonly session = {
    subscribe: async (options: McpEventSubscribe): Promise<McpEventStream> => {
      this.reportGap = options.onGap
      return this
    }
  }

  next(): Promise<McpEventOccurrence | null> {
    return new Promise((resolve) => {
      this.waiting = resolve
    })
  }

  async cancel(): Promise<void> {
    this.waiting?.(null)
  }

  async deliver(eventId: string): Promise<void> {
    await vi.waitFor(() => expect(this.waiting).not.toBeNull())
    const { waiting } = this
    this.waiting = null
    waiting?.(occurrence(eventId))
  }
}

type Written = Pick<McpEventAdvance, 'gap' | 'cursor'> & { event: string | null }

describe('the order a subscription is written in', () => {
  let stream: HandStream
  let stopping: AbortController
  /** What landed, in order. */
  let written: Written[]
  /** Decides each write, in the order they were asked for. */
  let answer: (change: McpEventAdvance) => Promise<void>
  let receiver: McpEventReceiver

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stream = new HandStream()
    stopping = new AbortController()
    written = []
    answer = () => Promise.resolve()
    const store = {
      advance: async (_subId: string, change: McpEventAdvance): Promise<number> => {
        await answer(change)
        const { gap, cursor, event } = change
        written.push({ gap, cursor, event: event?.eventId ?? null })
        return 1
      }
    }
    receiver = new McpEventReceiver(SUB, undefined, {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a receiver only ever calls `advance`.
      store: () => store as unknown as McpEventStoreRemote,
      now: () => 1,
      onRows: () => undefined
    })
  })

  afterEach(() => {
    stopping.abort()
    vi.restoreAllMocks()
  })

  function receive(): Promise<unknown> {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a receiver only ever calls `subscribe`.
    const session = stream.session as unknown as McpEventSession
    return receiver.receive(Promise.resolve(session), stopping.signal, () => undefined)
  }

  it('writes a gap whose own write failed with the event that follows, never after it', async () => {
    void receive()
    await vi.waitFor(() => expect(written).toHaveLength(1))
    answer = () => Promise.reject(new Error('disk trouble'))
    stream.reportGap()
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())
    answer = () => Promise.resolve()
    await stream.deliver('one')
    await stream.deliver('two')
    await vi.waitFor(() => expect(written).toHaveLength(3))
    expect(written.slice(1)).toEqual([
      { gap: true, cursor: 'c0', event: 'one' },
      { gap: false, cursor: 'c0', event: 'two' }
    ])
  })

  it('holds an event back until the write of the gap before it has failed or landed', async () => {
    void receive()
    await vi.waitFor(() => expect(written).toHaveLength(1))
    let failGap = (): void => undefined
    const asked: McpEventAdvance[] = []
    answer = (change) => {
      asked.push(change)
      return asked.length === 1
        ? new Promise((_resolve, reject) => {
            failGap = () => reject(new Error('disk trouble'))
          })
        : Promise.resolve()
    }
    stream.reportGap()
    await stream.deliver('one')
    // Nothing here waits for more than its turn.
    await new Promise(setImmediate)
    // The event is here and its write is not even asked for yet.
    expect(asked).toHaveLength(1)
    failGap()
    await vi.waitFor(() => expect(written).toHaveLength(2))
    expect(written[1]).toEqual({ gap: true, cursor: 'c0', event: 'one' })
  })

  it('still owes the gap on the next connection when the event’s write failed with it', async () => {
    const ended = receive()
    await vi.waitFor(() => expect(written).toHaveLength(1))
    answer = () => Promise.reject(new Error('disk trouble'))
    stream.reportGap()
    await stream.deliver('one')
    expect(await ended).toMatchObject({ kind: 'transient' })
    answer = () => Promise.resolve()
    stream = new HandStream()
    void receive()
    await stream.deliver('one')
    await vi.waitFor(() => expect(written).toHaveLength(3))
    expect(written.slice(1)).toEqual([
      { gap: true, cursor: 'c0', event: null },
      { gap: false, cursor: 'c0', event: 'one' }
    ])
  })
})

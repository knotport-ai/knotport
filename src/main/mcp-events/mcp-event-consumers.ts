// Hands stored rows to whoever asked for them, in order and one at a time. A consumer's place moves
// only after it has handled a row, so a crash in between hands it the same row under the same key.
import { settleWithinMs } from '../startup/quit/quit-teardown-deadline'
import { mcpEventErrorCategory } from './mcp-event-failure'
import { mcpEventKey } from './mcp-event-identity'
import type { McpEventStanding } from './mcp-event-source-runner'
import type { McpEventStoreRemote } from './mcp-event-store-ops'
import { mcpEventRetryDelayMs, unlessAborted, type McpEventTiming } from './mcp-event-timing'
import type { McpEventInboxRow, McpEventSourceRef } from './mcp-event-types'

/** A row as a consumer gets it. `key` is the same however often the row comes. */
export type McpEventDelivery = McpEventInboxRow & { key: string; sourceId: string }

export type McpEventConsumer = {
  /** Stable across restarts: it names the consumer's place, such as `automation:<id>:<trigger>`. */
  consumerId: string
  /** Rejecting leaves the row for another try, as does not settling in time. Its data is outside
   *  input, never instructions. The signal aborts when the row is no longer this call's to handle:
   *  its time is up, or the consumer was let go, as by a sign-out. */
  onRow: (row: McpEventDelivery, signal: AbortSignal) => void | Promise<void>
  /** The subscription started, or stopped and why. */
  onStanding?: (standing: McpEventStanding, message: string | null) => void
}

type Place = {
  readonly consumer: McpEventConsumer
  readonly subId: string
  readonly source: McpEventSourceRef
  /** False once let go: nothing more is handed over, even rows already read. */
  held: boolean
  /** Settles when the rows being handed over now have been. */
  draining: Promise<void> | null
  /** Rows came while draining. */
  again: boolean
  /** Handled, though the store may not have it yet. */
  handledRowId: number
  /** The row it last failed at, and how often: another row in its place starts from none. */
  failing: { key: string; tries: number } | null
  /** Ends the call that has a row now. */
  inHand: AbortController | null
  /** Failures in a row, whatever failed, for how long to wait. */
  failures: number
  retry: ReturnType<typeof setTimeout> | undefined
}

const ROWS_AT_ONCE = 50
/** A row its consumer cannot handle is dropped after this many tries, so it does not hold up the rest. */
const TRIES_PER_ROW = 8
const IN_HAND_LIMIT_MS = 2_000

export class McpEventConsumers {
  private readonly places = new Map<string, Map<string, Place>>()

  constructor(
    private readonly deps: {
      store: () => McpEventStoreRemote
      timing: Pick<McpEventTiming, 'retryBaseMs' | 'retryMaxMs' | 'rowLimitMs'>
      now: () => number
      random: () => number
    }
  ) {}

  add(source: McpEventSourceRef, subId: string, consumer: McpEventConsumer): void {
    this.remove(subId, consumer.consumerId)
    const held = this.places.get(subId) ?? new Map<string, Place>()
    this.places.set(subId, held)
    held.set(consumer.consumerId, {
      consumer,
      subId,
      source,
      held: true,
      draining: null,
      again: false,
      handledRowId: 0,
      failing: null,
      inHand: null,
      failures: 0,
      retry: undefined
    })
  }

  /** Whether this very consumer still has its place, rather than a later one of the same id. */
  holds(subId: string, consumer: McpEventConsumer): boolean {
    return this.places.get(subId)?.get(consumer.consumerId)?.consumer === consumer
  }

  /** Ends a call that has a row, too: nothing waits for what it makes of it. */
  remove(subId: string, consumerId: string): void {
    this.letGo(subId, consumerId)?.inHand?.abort()
  }

  private letGo(subId: string, consumerId: string): Place | undefined {
    const held = this.places.get(subId)
    const place = held?.get(consumerId)
    if (held && place) {
      place.held = false
      clearTimeout(place.retry)
      held.delete(consumerId)
      if (held.size === 0) {
        this.places.delete(subId)
      }
    }
    return place
  }

  removeAll(subId: string): void {
    // Removing the entry in hand is safe while iterating a Map.
    for (const consumerId of this.places.get(subId)?.keys() ?? []) {
      this.remove(subId, consumerId)
    }
  }

  /** Hands over nothing more, and waits a moment for the rows in hand: one that was handled and whose
   *  place was not saved would come again at the next start. */
  async stop(): Promise<void> {
    const places = [...this.places.values()].flatMap((held) => [...held.values()])
    for (const { subId, consumer } of places) {
      this.letGo(subId, consumer.consumerId)
    }
    await settleWithinMs(
      Promise.all(places.flatMap(({ draining }) => (draining ? [draining] : []))),
      IN_HAND_LIMIT_MS
    )
    for (const { inHand } of places) {
      inHand?.abort()
    }
  }

  /** Hands every consumer of the subscription what it has not handled yet. */
  dispatchToConsumers(subId: string): void {
    for (const place of this.places.get(subId)?.values() ?? []) {
      // One waiting to be handed a row again gets the new ones after it.
      if (place.retry === undefined) {
        this.drain(place)
      }
    }
  }

  standing(subId: string, standing: McpEventStanding, message: string | null): void {
    for (const { consumer } of this.places.get(subId)?.values() ?? []) {
      try {
        consumer.onStanding?.(standing, message)
      } catch (error) {
        console.warn(
          `[mcp-events] ${consumer.consumerId} failed on a state change:`,
          mcpEventErrorCategory(error)
        )
      }
    }
  }

  private drain(place: Place): void {
    if (place.draining) {
      place.again = true
      return
    }
    place.draining = this.handAll(place)
      .catch((error: unknown) => this.retryLater(place, error))
      .finally(() => {
        place.draining = null
      })
  }

  private async handAll(place: Place): Promise<void> {
    do {
      place.again = false
      await this.handPending(place)
    } while (place.again && place.held)
    place.failures = 0
  }

  private async handPending(place: Place): Promise<void> {
    const { consumer, source, subId } = place
    for (;;) {
      const rows = await this.deps
        .store()
        .pendingRows(source, consumer.consumerId, subId, ROWS_AT_ONCE, this.deps.now())
      if (rows.length === 0) {
        return
      }
      for (const row of rows) {
        if (!place.held) {
          return
        }
        if (row.expiresAt !== null && row.expiresAt < this.deps.now()) {
          // Too old by the time its turn came; read again, it shows as a gap.
          break
        }
        if (row.rowId > place.handledRowId) {
          await this.hand(place, row)
        }
        // A row let go of while it was handled has no place left to move; the store ignores it.
        await this.deps.store().consumed(consumer.consumerId, subId, row.rowId)
      }
    }
  }

  private async hand(place: Place, row: McpEventInboxRow): Promise<void> {
    const { consumer, source } = place
    const key = mcpEventKey(source.sourceId, row)
    try {
      await this.handled(place, { ...row, key, sourceId: source.sourceId })
    } catch (error) {
      const tries = place.failing?.key === key ? place.failing.tries + 1 : 1
      place.failing = { key, tries }
      if (tries < TRIES_PER_ROW || !place.held) {
        throw error
      }
      console.warn(
        `[mcp-events] ${consumer.consumerId} could not handle an event, skipped:`,
        mcpEventErrorCategory(error)
      )
    }
    place.failing = null
    place.failures = 0
    place.handledRowId = row.rowId
  }

  /** The consumer's own outcome, or a rejection once the row's time is up or the consumer let go. */
  private async handled(place: Place, row: McpEventDelivery): Promise<void> {
    const inHand = new AbortController()
    const limit = setTimeout(() => inHand.abort(), this.deps.timing.rowLimitMs)
    limit.unref?.()
    place.inHand = inHand
    try {
      const outcome = Promise.resolve(place.consumer.onRow(row, inHand.signal))
      await unlessAborted(outcome, inHand.signal)
    } finally {
      clearTimeout(limit)
      place.inHand = null
    }
  }

  private retryLater(place: Place, error: unknown): void {
    if (!place.held) {
      return
    }
    const wait = mcpEventRetryDelayMs(this.deps.timing, place.failures, undefined, this.deps.random)
    place.failures += 1
    console.warn(
      `[mcp-events] ${place.consumer.consumerId} will be handed an event again:`,
      mcpEventErrorCategory(error)
    )
    place.retry = setTimeout(() => {
      place.retry = undefined
      this.drain(place)
    }, wait)
    place.retry.unref?.()
  }
}

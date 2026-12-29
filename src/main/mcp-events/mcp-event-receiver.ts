// Receives one subscription into the inbox: each event is stored, with the cursor past it, before the
// next one is asked for.
import { mcpEventErrorCategory, mcpEventFailureOf, type McpEventFailure } from './mcp-event-failure'
import { keptCursor } from './mcp-event-occurrence'
import type { McpEventSession, McpEventStream } from './mcp-event-session'
import type { McpEventStoreRemote } from './mcp-event-store-ops'
import { unlessAborted } from './mcp-event-timing'
import type { McpEventAdvance, McpEventDeliveryMode, McpEventSubscription } from './mcp-event-types'

export type McpEventReceiverDeps = {
  store: () => McpEventStoreRemote
  now: () => number
  /** New rows are in the inbox. */
  onRows: (subId: string) => void
}

export class McpEventReceiver {
  private cursor: string | null
  private savedCursor: string | null
  /** The server has answered before, so a start without a cursor may skip events. */
  private answered: boolean
  /** Events may have been missed and no row says so yet. */
  private gapOwed = false
  private cursorResetAt: number | null = null
  private stream: McpEventStream | null = null
  /** Writes run one at a time, so what follows a gap is never stored without it. */
  private writes: Promise<void> = Promise.resolve()

  constructor(
    /** Replaced when its consumers' reach back changes, for the next time it connects. */
    public sub: McpEventSubscription,
    private readonly delivery: McpEventDeliveryMode | undefined,
    private readonly deps: McpEventReceiverDeps
  ) {
    this.cursor = sub.cursor
    this.savedCursor = sub.cursor
    this.answered = sub.cursorSavedAt !== null
  }

  /** Receives until the subscription ends, and says why it did. */
  async receive(
    connected: Promise<McpEventSession>,
    signal: AbortSignal,
    onActive: () => void
  ): Promise<McpEventFailure> {
    let stream: McpEventStream | null = null
    const cancel = (): void => void stream?.cancel().catch(() => undefined)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const session = await unlessAborted(connected, signal)
      this.gapOwed ||= this.cursor === null && this.answered
      // Read only now: its consumers may have changed while it connected.
      const { sub } = this
      stream = await session.subscribe({
        name: sub.eventName,
        arguments: sub.arguments,
        cursor: this.cursor,
        maxAgeMs: sub.maxAgeMs,
        delivery: this.delivery,
        onGap: () => {
          // The cursor the server reports here is not saved: its response can still hold events that
          // are not in the inbox. The stream's own cursor moves past them once they are.
          this.gapOwed = true
          void this.saveCursor()
        }
      })
      this.stream = stream
      await this.write(stream, { deliveryMode: stream.deliveryMode })
      onActive()
      while (!signal.aborted) {
        const event = await stream.next()
        if (!event) {
          break
        }
        await this.write(stream, { event })
      }
      return { kind: 'closed', message: 'The subscription ended.' }
    } catch (error) {
      return mcpEventFailureOf(error)
    } finally {
      signal.removeEventListener('abort', cancel)
      if (stream) {
        await this.saveCursor()
        this.cursor = keptCursor(stream.cursor)
        this.stream = null
        await stream.cancel().catch(() => undefined)
      }
    }
  }

  /** Saves the cursor if it moved since it was last saved. */
  async saveCursor(): Promise<void> {
    if (!this.stream) {
      return
    }
    // Not saved is only later: the next save, or the next event's own write, covers it.
    await this.write(this.stream, {}).catch((error: unknown) =>
      console.warn('[mcp-events] a cursor was not saved:', mcpEventErrorCategory(error))
    )
  }

  /** Drops a cursor the server refused, once: false when it refused another within the window.
   *  Starting without one after the server has answered is a gap, which `receive` records. */
  startFromNow(windowMs: number): boolean {
    const now = this.deps.now()
    if (this.cursorResetAt !== null && now - this.cursorResetAt < windowMs) {
      return false
    }
    this.cursorResetAt = now
    this.cursor = null
    return true
  }

  private write(
    stream: McpEventStream,
    change: Omit<McpEventAdvance, 'cursor' | 'gap'>
  ): Promise<void> {
    const written = this.writes.then(() => this.advance(stream, change))
    this.writes = written.catch(() => undefined)
    return written
  }

  /** Takes the cursor and any gap owed at its turn: a gap whose write failed goes with this one. */
  private async advance(
    stream: McpEventStream,
    change: Omit<McpEventAdvance, 'cursor' | 'gap'>
  ): Promise<void> {
    const gap = this.gapOwed
    const cursor = keptCursor(stream.cursor)
    if (!gap && !change.event && !change.deliveryMode && cursor === this.savedCursor) {
      return
    }
    this.gapOwed = false
    try {
      const { subId } = this.sub
      const added = await this.deps
        .store()
        .advance(subId, { ...change, gap, cursor }, this.deps.now())
      this.savedCursor = cursor
      this.answered = true
      if (added > 0) {
        this.deps.onRows(subId)
      }
    } catch (error) {
      this.gapOwed ||= gap
      throw error
    }
  }
}

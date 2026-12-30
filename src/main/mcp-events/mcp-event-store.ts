// The event inbox (mcp-events.sqlite). Runs only in the bots DB worker; the main side reaches it
// through mcp-event-store-ops.ts. An event and the cursor past it land in one transaction, so a crash
// either repeats the event, which its id then drops, or has it. Whatever reads names the sign-in it
// reads for, and gets nothing once that has ended.
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import {
  ensureIncrementalAutoVacuum,
  runBoundedIncrementalVacuum
} from '../sqlite/incremental-auto-vacuum'
import SyncDatabase from '../sqlite/sync-database'
import { McpEventRowTable, type McpEventRowLimits } from './mcp-event-row-table'
import { McpEventSourceTable, type McpEventSourceFinding } from './mcp-event-source-table'
import { migrateMcpEvents } from './mcp-event-store-schema'
import { McpEventSubscriptionTable, type McpEventHold } from './mcp-event-subscription-table'
import type {
  McpEventAdvance,
  McpEventInboxRow,
  McpEventServerKey,
  McpEventSource,
  McpEventSourceChange,
  McpEventSourceRef,
  McpEventSubscription,
  McpEventSubscriptionState,
  McpEventSubscriptionSummary
} from './mcp-event-types'

const DAY_MS = 24 * 60 * 60 * 1000

export type McpEventStoreLimits = McpEventRowLimits & {
  /** How long a subscription no consumer holds keeps its cursor and rows, such as another account's. */
  unusedMs: number
}

export const MCP_EVENT_LIMITS: McpEventStoreLimits = {
  rows: 2_000,
  rowAgeMs: 14 * DAY_MS,
  unusedMs: 30 * DAY_MS
}

export class McpEventStore {
  private readonly sourceTable: McpEventSourceTable
  private readonly subscriptionTable: McpEventSubscriptionTable
  private readonly rowTable: McpEventRowTable

  private constructor(
    private readonly db: SyncDatabase,
    private readonly limits: McpEventStoreLimits
  ) {
    this.sourceTable = new McpEventSourceTable(db)
    this.subscriptionTable = new McpEventSubscriptionTable(db)
    this.rowTable = new McpEventRowTable(db, limits)
  }

  static open(path: string, limits: McpEventStoreLimits = MCP_EVENT_LIMITS): McpEventStore {
    const db = new SyncDatabase(path)
    try {
      ensureIncrementalAutoVacuum(db, { allowVacuumConversion: false })
      db.pragma('busy_timeout = 5000')
      db.pragma('foreign_keys = ON')
      if (migrateMcpEvents(db) === 'read-only') {
        throw new Error('A newer Knotport changed this computer’s event inbox. Update to use it.')
      }
      if (path !== ':memory:') {
        db.pragma('journal_mode = WAL')
        hardenSqliteDatabaseFiles(path)
      }
      return new McpEventStore(db, limits)
    } catch (error) {
      db.close()
      throw error
    }
  }

  dispose(): void {
    this.db.close()
  }

  shrinkMemory(): void {
    this.db.pragma('shrink_memory')
  }

  /** Starts a run with nobody signed in and nothing held. */
  beginRun(now: number): void {
    this.transaction(() => {
      this.sourceTable.signOutAll()
      this.subscriptionTable.letAllGo(now)
    })
    this.tidy(now)
  }

  /** Drops rows past their age, one subscription at a time, and subscriptions nothing has used for a
   *  long time. A quiet subscription has no other moment for it. */
  tidy(now: number): void {
    this.subscriptionTable.dropUnusedSince(now - this.limits.unusedMs)
    for (const subId of this.subscriptionTable.allIds()) {
      this.transaction(() => this.rowTable.prune(subId, now))
    }
    runBoundedIncrementalVacuum(this.db)
  }

  // Sources

  /** Makes this the one principal signed in to a server, or none. The others' subscriptions are let
   *  go of now, which is when their time unused starts. */
  usePrincipal(
    server: McpEventServerKey,
    principalKey: string | null,
    now: number
  ): McpEventSource | null {
    return this.transaction(() => {
      this.subscriptionTable.letOthersGo(server, principalKey, now)
      this.sourceTable.signOutOthers(server, principalKey)
      return principalKey === null ? null : this.sourceTable.signIn(server, principalKey)
    })
  }

  source(ref: McpEventSourceRef): McpEventSource | null {
    return this.sourceTable.read(ref)
  }

  /** The signed-in ones. */
  sources(): McpEventSource[] {
    return this.sourceTable.list()
  }

  /** Switching one off forgets where it was: events sent while it is off are never fetched later.
   *  Returns the source as it is now. */
  setSourceEnabled(ref: McpEventSourceRef, enabled: boolean): McpEventSource | null {
    return this.transaction(() => {
      if (!this.source(ref)) {
        return null
      }
      this.sourceTable.setEnabled(ref.sourceId, enabled)
      if (!enabled) {
        this.subscriptionTable.forgetCursors(ref.sourceId)
      }
      return this.source(ref)
    })
  }

  noteSource(sourceId: string, found: McpEventSourceFinding): void {
    this.sourceTable.note(sourceId, found)
  }

  /** What the server refused may be tried again. What was found of the server itself holds until it is
   *  the server that changed. */
  sourceChanged(sourceId: string, what: McpEventSourceChange): void {
    this.transaction(() => {
      if (what === 'server') {
        this.sourceTable.forgetFindings(sourceId)
      }
      this.subscriptionTable.reactivate(sourceId)
    })
  }

  // Subscriptions

  subscription(ref: McpEventSourceRef, subId: string): McpEventSubscription | null {
    const sub = this.source(ref) && this.subscriptionTable.read(subId)
    return sub?.sourceId === ref.sourceId ? sub : null
  }

  subscriptions(ref: McpEventSourceRef): McpEventSubscriptionSummary[] {
    return this.source(ref) ? this.subscriptionTable.list(ref.sourceId) : []
  }

  /** A consumer takes the subscription. One that is new to it starts after the rows already there.
   *  Null, and nothing is changed, once the sign-in has ended or for another source's subscription. */
  hold(input: McpEventHold, now: number): McpEventSubscription | null {
    return this.transaction(() => {
      const { source, subId } = input
      const existing = this.subscriptionTable.read(subId)
      return this.source(source) && (!existing || existing.sourceId === source.sourceId)
        ? this.subscriptionTable.hold(input, this.rowTable.head(subId), now)
        : null
    })
  }

  /** A consumer is done with the subscription. The last one's leaving removes it, cursor and rows.
   *  Null then, and as for `hold`. */
  letGo(
    ref: McpEventSourceRef,
    consumerId: string,
    subId: string,
    refCount: number,
    now: number
  ): McpEventSubscription | null {
    return this.transaction(() =>
      this.subscription(ref, subId)
        ? this.subscriptionTable.letGo(consumerId, subId, refCount, now)
        : null
    )
  }

  settle(subId: string, state: McpEventSubscriptionState, error: string | null): void {
    this.subscriptionTable.settle(subId, state, error)
  }

  // Inbox

  /** Adds what arrived and moves the cursor past it, together. Returns how many rows are new. */
  advance(subId: string, change: McpEventAdvance, now: number): number {
    return this.transaction(() => {
      const held = this.subscriptionTable.read(subId)
      if (!held) {
        return 0
      }
      const gap = change.gap === true && this.rowTable.add(held, null, now)
      const event = change.event !== undefined && this.rowTable.add(held, change.event, now)
      this.subscriptionTable.advance(subId, change, { gap, event }, now)
      if (gap || event) {
        this.rowTable.prune(subId, now)
      }
      return Number(gap) + Number(event)
    })
  }

  /** What a consumer has not handled yet and still wants. Nothing once the sign-in has ended. */
  pendingRows(
    ref: McpEventSourceRef,
    consumerId: string,
    subId: string,
    limit: number,
    now: number
  ): McpEventInboxRow[] {
    return this.transaction(() => {
      const place = this.subscriptionTable.place(ref, consumerId, subId)
      if (!place) {
        return []
      }
      this.rowTable.prune(subId, now)
      return this.rowTable.after(subId, place, limit, now)
    })
  }

  /** The consumer has handled everything up to this row. */
  consumed(consumerId: string, subId: string, rowId: number): void {
    this.subscriptionTable.movePlace(consumerId, subId, rowId)
  }

  private transaction<T>(write: () => T): T {
    if (this.db.isTransaction) {
      return write()
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }
}

import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { mcpEventSubscriptionId } from './mcp-event-identity'
import { MCP_EVENT_LIMITS, McpEventStore, type McpEventStoreLimits } from './mcp-event-store'
import { mcpEventStoreFile } from './mcp-event-store-file'
import type { McpEventInboxRow, McpEventOccurrence, McpEventSource } from './mcp-event-types'

const NOW = Date.UTC(2026, 11, 28, 12)
const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const SERVER = { kind: 'knotport-cloud', serverId: 'cloud' } as const

function occurrence(eventId: string, event: Partial<McpEventOccurrence> = {}): McpEventOccurrence {
  return { eventId, occurredAt: NOW, ageMs: 0, dataJson: '{}', ...event }
}

describe('McpEventStore', () => {
  let folder: string
  let path: string
  let store: McpEventStore

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'mcp-event-store-'))
    path = mcpEventStoreFile(folder)
    store = McpEventStore.open(path)
  })

  afterEach(() => {
    store.dispose()
    rmSync(folder, { recursive: true, force: true })
  })

  function reopen(limits?: Partial<McpEventStoreLimits>): void {
    store.dispose()
    store = McpEventStore.open(path, { ...MCP_EVENT_LIMITS, ...limits })
  }

  /** Signed in; whoever was before is not any more. */
  function source(principalKey = 'account-a', now = NOW): McpEventSource {
    const signedIn = store.usePrincipal(SERVER, principalKey, now)
    if (!signedIn) {
      throw new Error('The store took no sign-in.')
    }
    return signedIn
  }

  type Holding = { consumerId?: string; now?: number; maxAgeMs?: number | null; refCount?: number }

  function hold(from: McpEventSource, options: Holding = {}): string {
    const { consumerId = 'test:one', now = NOW, maxAgeMs = null, refCount = 1 } = options
    const subId = mcpEventSubscriptionId(from, 'knotport.test.changed', {})
    const held = store.hold(
      {
        subId,
        source: from,
        eventName: 'knotport.test.changed',
        arguments: {},
        maxAgeMs,
        consumerId,
        refCount
      },
      now
    )
    expect(held).toMatchObject({ subId, refCount })
    return subId
  }

  /** What a consumer is still to be handed. */
  function pending(
    from: McpEventSource,
    subId: string,
    consumerId = 'test:one',
    now = NOW
  ): McpEventInboxRow[] {
    return store.pendingRows(from, consumerId, subId, 100, now)
  }

  const ids = (rows: McpEventInboxRow[]): string[] => rows.map((row) => row.eventId ?? 'gap')

  /** Every row in the file, whoever may read it. */
  function stored(subId: string): string[] {
    const db = new SyncDatabase(path, { readonly: true })
    const rows = db
      .prepare('SELECT event_id FROM mcp_event_inbox WHERE sub_id = ? ORDER BY row_id')
      .all(subId)
    db.close()
    return rows.map((row) => String(row.event_id ?? 'gap'))
  }

  /** Both tables a hold or a release writes to, as the file has them. */
  function holdings(): unknown[] {
    const db = new SyncDatabase(path, { readonly: true })
    const rows = ['mcp_event_subscriptions', 'mcp_event_consumers'].map((table) =>
      db.prepare(`SELECT * FROM ${table} ORDER BY sub_id`).all()
    )
    db.close()
    return rows
  }

  it('makes the four tables in its own file, readable by its owner alone', () => {
    const db = new SyncDatabase(path, { readonly: true })
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'mcp_%'")
      .all()
      .map((row) => row.name)
    db.close()
    expect(tables.toSorted()).toEqual([
      'mcp_event_consumers',
      'mcp_event_inbox',
      'mcp_event_sources',
      'mcp_event_subscriptions'
    ])
    if (process.platform !== 'win32') {
      expect(statSync(path).mode & 0o077).toBe(0)
    }
  })

  it('adds a source switched off, and once', () => {
    const added = source()
    expect(added).toMatchObject({ enabled: false, supported: null })
    expect(store.setSourceEnabled(added, true)).toMatchObject({ enabled: true })
    expect(source()).toEqual({ ...added, enabled: true })
    expect(store.sources()).toHaveLength(1)
  })

  it('refuses a row that is not marked as outside input', () => {
    const subId = hold(source())
    const db = new SyncDatabase(path)
    expect(() =>
      db
        .prepare(
          `INSERT INTO mcp_event_inbox (sub_id, kind, event_name, received_at, tainted)
           VALUES (?, 'event', 'x', 0, 0)`
        )
        .run(subId)
    ).toThrow('CHECK')
    db.close()
  })

  it('adds a repeated event once, while its cursor still moves', () => {
    const from = source()
    const subId = hold(from)
    expect(store.advance(subId, { event: occurrence('one'), cursor: 'c0' }, NOW)).toBe(1)
    expect(store.advance(subId, { event: occurrence('one'), cursor: 'c1' }, NOW + 1)).toBe(0)
    expect(ids(pending(from, subId))).toEqual(['one'])
    expect(store.subscription(from, subId)).toMatchObject({ cursor: 'c1', lastEventAt: NOW })
  })

  it('adds neither the event nor the gap when the cursor cannot be saved', () => {
    const from = source()
    const subId = hold(from)
    store.advance(subId, { cursor: 'c0' }, NOW)
    const db = new SyncDatabase(path)
    db.exec(`CREATE TRIGGER refuse BEFORE UPDATE OF cursor ON mcp_event_subscriptions
      BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`)
    db.close()
    expect(() =>
      store.advance(subId, { gap: true, event: occurrence('one'), cursor: 'c1' }, NOW)
    ).toThrow('disk trouble')
    expect(stored(subId)).toEqual([])
    expect(store.subscription(from, subId)?.cursor).toBe('c0')
  })

  it('puts a gap before the event that came with it', () => {
    const from = source()
    const subId = hold(from)
    store.advance(subId, { gap: true, event: occurrence('one'), cursor: 'c1' }, NOW)
    expect(ids(pending(from, subId))).toEqual(['gap', 'one'])
  })

  it('tells an event kept without its data from one with it', () => {
    const from = source()
    const subId = hold(from)
    store.advance(subId, { event: occurrence('big', { dataJson: null }), cursor: null }, NOW)
    const small = occurrence('small', { dataJson: '{"ok":true}' })
    store.advance(subId, { event: small, cursor: null }, NOW)
    expect(pending(from, subId)).toMatchObject([
      { eventId: 'big', data: null, oversized: true, occurredAt: NOW, tainted: true },
      { eventId: 'small', data: { ok: true }, oversized: false }
    ])
  })

  it('shows lists no cursor', () => {
    const from = source()
    const subId = hold(from)
    store.advance(subId, { cursor: 'c0' }, NOW)
    const [listed] = store.subscriptions(from)
    expect(listed).toMatchObject({ subId, state: 'active', refCount: 1 })
    expect(JSON.stringify(listed)).not.toContain('c0')
  })

  it('keeps the newest rows, and shows a consumer still behind them one gap', () => {
    reopen({ rows: 3 })
    const from = source()
    const subId = hold(from, { consumerId: 'test:behind' })
    for (const eventId of ['1', '2', '3', '4', '5']) {
      store.advance(subId, { event: occurrence(eventId), cursor: eventId }, NOW)
    }
    const behind = pending(from, subId, 'test:behind')
    expect(ids(behind)).toEqual(['gap', '3', '4', '5'])
    expect(behind[0]?.kind).toBe('gap')
    store.consumed('test:behind', subId, behind[0]!.rowId)
    expect(ids(pending(from, subId, 'test:behind'))).toEqual(['3', '4', '5'])
    // A consumer that had read everything before the rows went sees no gap.
    hold(from, { consumerId: 'test:current' })
    store.advance(subId, { event: occurrence('6'), cursor: '6' }, NOW)
    expect(ids(pending(from, subId, 'test:current'))).toEqual(['6'])
  })

  it('moves each consumer on its own and never back', () => {
    const from = source()
    const subId = hold(from)
    hold(from, { consumerId: 'test:two' })
    store.advance(subId, { event: occurrence('a'), cursor: null }, NOW)
    store.advance(subId, { event: occurrence('b'), cursor: null }, NOW)
    const [first, second] = pending(from, subId)
    store.consumed('test:one', subId, second!.rowId)
    store.consumed('test:one', subId, first!.rowId)
    expect(pending(from, subId)).toEqual([])
    expect(pending(from, subId, 'test:two')).toHaveLength(2)
  })

  it('removes a subscription with its last consumer, not before', () => {
    const from = source()
    const subId = hold(from)
    hold(from, { consumerId: 'test:two', refCount: 2 })
    store.advance(subId, { event: occurrence('a'), cursor: 'c1' }, NOW)
    expect(store.letGo(from, 'test:one', subId, 1, NOW)).toMatchObject({
      cursor: 'c1',
      refCount: 1
    })
    expect(store.letGo(from, 'test:two', subId, 0, NOW)).toBeNull()
    expect(store.subscription(from, subId)).toBeNull()
    hold(from)
    expect(stored(subId)).toEqual([])
  })

  it('forgets a source’s places when it is switched off', () => {
    const from = source()
    const subId = hold(from)
    store.advance(subId, { cursor: 'c1' }, NOW)
    store.setSourceEnabled(from, false)
    expect(store.subscription(from, subId)).toMatchObject({ cursor: null, cursorSavedAt: null })
  })

  describe('whose rows are read', () => {
    it('separates accounts on one server by principal', () => {
      const fromA = source('account-a')
      const a = hold(fromA)
      store.advance(a, { event: occurrence('same id'), cursor: 'ca' }, NOW)
      const fromB = source('account-b')
      const b = hold(fromB)
      expect(a).not.toBe(b)
      store.advance(b, { event: occurrence('same id'), cursor: 'cb' }, NOW)
      expect([stored(a), stored(b)]).toEqual([['same id'], ['same id']])
      expect(store.subscription(fromB, b)?.cursor).toBe('cb')
      // Neither under its own sign-in, which has ended, nor under the one there is now.
      expect(store.subscription(fromA, a)).toBeNull()
      expect(store.subscription(fromB, a)).toBeNull()
      expect(pending(fromA, a)).toEqual([])
      expect(pending(fromB, a)).toEqual([])
      expect(store.sources().map(({ principalKey }) => principalKey)).toEqual(['account-b'])
    })

    it('gives each sign-in of one account its own number, and reads for the latest alone', () => {
      const first = source()
      const subId = hold(first)
      store.advance(subId, { event: occurrence('one'), cursor: 'c0' }, NOW)
      expect(source().generation).toBe(first.generation)
      expect(store.usePrincipal(SERVER, null, NOW)).toBeNull()
      expect(pending(first, subId)).toEqual([])
      const second = source()
      expect(second.generation).toBe(first.generation + 1)
      expect(pending(first, subId)).toEqual([])
      expect(store.source(first)).toBeNull()
      expect(ids(pending(second, subId))).toEqual(['one'])
    })

    describe('when a subscription is taken or let go of', () => {
      const LATER = NOW + DAY

      /** A subscription of the first account that two consumers hold and that has a cursor. */
      function ofFirstAccount(): { from: McpEventSource; subId: string } {
        const from = source('account-a')
        const subId = hold(from)
        hold(from, { consumerId: 'test:two', refCount: 2 })
        store.advance(subId, { event: occurrence('one'), cursor: 'secret of a' }, NOW)
        return { from, subId }
      }

      function take(from: McpEventSource, subId: string): unknown {
        const input = {
          subId,
          source: from,
          eventName: 'knotport.test.changed',
          arguments: {},
          maxAgeMs: 5 * MINUTE,
          consumerId: 'test:intruder',
          refCount: 1
        }
        return store.hold(input, LATER)
      }

      it('refuses another account the subscription, and changes nothing of it', () => {
        const { subId } = ofFirstAccount()
        const fromB = source('account-b')
        const before = holdings()
        expect(take(fromB, subId)).toBeNull()
        expect(store.letGo(fromB, 'test:one', subId, 1, LATER)).toBeNull()
        expect(store.letGo(fromB, 'test:one', subId, 0, LATER)).toBeNull()
        expect(holdings()).toEqual(before)
      })

      it('refuses another server of the same account, too', () => {
        const { subId } = ofFirstAccount()
        const other = store.usePrincipal(
          { kind: 'mcp-server', serverId: 'other' },
          'account-a',
          NOW
        )
        const before = holdings()
        expect(take(other!, subId)).toBeNull()
        expect(store.letGo(other!, 'test:one', subId, 1, LATER)).toBeNull()
        expect(holdings()).toEqual(before)
      })

      it('refuses a sign-in that has ended, also once the same account is back', () => {
        const { from, subId } = ofFirstAccount()
        store.usePrincipal(SERVER, null, NOW)
        const signedOut = holdings()
        expect(take(from, subId)).toBeNull()
        expect(store.letGo(from, 'test:one', subId, 1, LATER)).toBeNull()
        expect(holdings()).toEqual(signedOut)

        const again = source('account-a')
        const back = holdings()
        expect(take(from, subId)).toBeNull()
        expect(store.letGo(from, 'test:one', subId, 1, LATER)).toBeNull()
        expect(holdings()).toEqual(back)
        // The current one may.
        expect(store.letGo(again, 'test:one', subId, 1, LATER)).toMatchObject({
          cursor: 'secret of a',
          refCount: 1
        })
        expect(ids(pending(again, subId))).toEqual([])
        expect(ids(pending(again, subId, 'test:two'))).toEqual(['one'])
      })
    })

    it('has nobody signed in at the start of a run', () => {
      const from = source()
      const subId = hold(from)
      store.advance(subId, { event: occurrence('one'), cursor: 'c0' }, NOW)
      store.beginRun(NOW)
      expect(store.sources()).toEqual([])
      expect(store.source(from)).toBeNull()
      expect(pending(from, subId)).toEqual([])
    })

    it('leaves another server’s sign-in alone', () => {
      const from = source()
      const other = store.usePrincipal({ kind: 'mcp-server', serverId: 'other' }, 'account-a', NOW)
      expect(store.sources()).toHaveLength(2)
      store.usePrincipal(SERVER, null, NOW)
      expect(store.sources()).toEqual([other])
      expect(store.source(from)).toBeNull()
    })
  })

  describe('how old an event may be', () => {
    it('reaches back as far as the longest of its consumers asked for', () => {
      const from = source()
      const subId = hold(from, { consumerId: 'test:short', maxAgeMs: 5 * MINUTE })
      const reach = (): number | null | undefined => store.subscription(from, subId)?.maxAgeMs
      expect(reach()).toBe(5 * MINUTE)
      hold(from, { consumerId: 'test:long', maxAgeMs: 60 * MINUTE })
      expect(reach()).toBe(60 * MINUTE)
      hold(from, { consumerId: 'test:short', maxAgeMs: 10 * MINUTE })
      expect(reach()).toBe(60 * MINUTE)
      hold(from, { consumerId: 'test:all' })
      expect(reach()).toBeNull()
      expect(store.letGo(from, 'test:all', subId, 2, NOW)?.maxAgeMs).toBe(60 * MINUTE)
      expect(store.letGo(from, 'test:long', subId, 1, NOW)?.maxAgeMs).toBe(10 * MINUTE)
    })

    it('hands each consumer the events young enough for it, and one gap for those before', () => {
      const from = source()
      const subId = hold(from, { consumerId: 'test:short', maxAgeMs: 5 * MINUTE })
      hold(from, { consumerId: 'test:long', maxAgeMs: 60 * MINUTE })
      const arrive = (eventId: string, ageMs: number): void =>
        void store.advance(subId, { event: occurrence(eventId, { ageMs }), cursor: null }, NOW)
      arrive('new 1', 0)
      arrive('old 1', 30 * MINUTE)
      arrive('old 2', 20 * MINUTE)
      arrive('new 2', MINUTE)

      const all = ['new 1', 'old 1', 'old 2', 'new 2']
      expect(ids(pending(from, subId, 'test:long'))).toEqual(all)
      const first = pending(from, subId, 'test:short')
      expect(ids(first)).toEqual(['new 1'])
      store.consumed('test:short', subId, first[0]!.rowId)
      const rest = pending(from, subId, 'test:short')
      expect(ids(rest)).toEqual(['gap', 'new 2'])
      store.consumed('test:short', subId, rest[0]!.rowId)
      expect(ids(pending(from, subId, 'test:short'))).toEqual(['new 2'])
      // Five minutes on it has all become too old for one and not for the other.
      const later = NOW + 5 * MINUTE
      expect(ids(pending(from, subId, 'test:short', later))).toEqual(['gap'])
      expect(ids(pending(from, subId, 'test:long', later))).toEqual(all)
    })
  })

  describe('what is removed in time', () => {
    it('drops rows past their age before a read, though nothing new arrived', () => {
      const from = source()
      const subId = hold(from)
      store.advance(subId, { event: occurrence('old'), cursor: null }, NOW - 13 * DAY)
      store.advance(subId, { event: occurrence('new'), cursor: null }, NOW)
      expect(ids(pending(from, subId))).toEqual(['old', 'new'])
      expect(ids(pending(from, subId, 'test:one', NOW + 2 * DAY))).toEqual(['gap', 'new'])
      expect(stored(subId)).toEqual(['new'])
    })

    it('drops them, of every account, at a start and whenever it tidies', () => {
      const a = hold(source('account-a'))
      store.advance(a, { event: occurrence('a'), cursor: null }, NOW)
      const b = hold(source('account-b'))
      store.advance(b, { event: occurrence('b'), cursor: null }, NOW + DAY)
      store.tidy(NOW + 14 * DAY + 1)
      expect([stored(a), stored(b)]).toEqual([[], ['b']])
      store.beginRun(NOW + 15 * DAY + 1)
      expect([stored(a), stored(b)]).toEqual([[], []])
    })

    it('drops a subscription a month after it was last let go, not after it was taken', () => {
      const from = source('account-a', NOW - 90 * DAY)
      const subId = hold(from, { now: NOW - 90 * DAY })
      store.tidy(NOW)
      expect(store.subscription(from, subId)).not.toBeNull()
      store.usePrincipal(SERVER, null, NOW)
      store.tidy(NOW + 29 * DAY)
      const again = source('account-a', NOW + 29 * DAY)
      expect(store.subscription(again, subId)).toMatchObject({ refCount: 0 })
      store.tidy(NOW + 31 * DAY)
      expect(store.subscription(again, subId)).toBeNull()
    })

    it('counts a run that ended without a word as use until the next start', () => {
      const subId = hold(source('account-a', NOW - 90 * DAY), { now: NOW - 90 * DAY })
      store.beginRun(NOW)
      expect(store.subscription(source(), subId)).toMatchObject({ refCount: 0 })
      store.beginRun(NOW + 31 * DAY)
      expect(store.subscription(source(), subId)).toBeNull()
    })

    it('does not start the month again with each start', () => {
      const subId = hold(source())
      store.beginRun(NOW + DAY)
      store.beginRun(NOW + 20 * DAY)
      store.beginRun(NOW + 32 * DAY)
      expect(store.subscription(source(), subId)).toBeNull()
    })
  })
})

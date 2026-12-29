// An event inbox over a real file through the bots DB worker's own client and handler, connected with
// the real MCP client to a loopback server.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { BotsDbWorkerClient } from '../bots/db-worker/bots-db-worker-client'
import { closeBotsDbStores, handleBotsDbRequest } from '../bots/db-worker/bots-db-worker-entry'
import SyncDatabase from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { inProcessWorker } from '../worker-threads/in-process-worker.test-fixture'
import type { McpEventConnection } from './mcp-event-connection'
import type { McpEventDelivery } from './mcp-event-consumers'
import { McpEventInbox } from './mcp-event-inbox'
import type { McpEventAcquire } from './mcp-event-lease'
import { EventServer } from './mcp-event-server.test-fixture'
import { McpEventSession } from './mcp-event-session'
import type { McpEventStanding } from './mcp-event-source-runner'
import { mcpEventStoreFile } from './mcp-event-store-file'
import type { McpEventStoreRemote } from './mcp-event-store-ops'
import { mcpEventSubscriptionOf } from './mcp-event-store-rows'
import type { McpEventTiming } from './mcp-event-timing'
import type { McpEventSource, McpEventSourceRef, McpEventSubscription } from './mcp-event-types'

export const EVENT_NAME = 'knotport.test.changed'

export const SERVER = { kind: 'mcp-server', serverId: 'server-1' } as const

export const TEST_TIMING: McpEventTiming = {
  retryBaseMs: 5,
  retryMaxMs: 40,
  stableMs: 60_000,
  cursorSaveMs: 20,
  wakeJitterMs: 30,
  reprobeMs: 60_000,
  cursorResetWindowMs: 60_000,
  pollIntervalFloorMs: 5,
  tidyMs: 60_000,
  rowLimitMs: 60_000
}

/** What one consumer saw, in order. */
export class RecordingConsumer {
  readonly rows: McpEventDelivery[] = []
  readonly standings: [McpEventStanding, string | null][] = []

  constructor(readonly consumerId = 'test:consumer') {}

  readonly onRow = (row: McpEventDelivery): void => void this.rows.push(row)
  readonly onStanding = (standing: McpEventStanding, message: string | null): void =>
    void this.standings.push([standing, message])

  get seen(): string[] {
    return this.rows.map((row) => row.eventId ?? 'gap')
  }

  get standing(): McpEventStanding | undefined {
    return this.standings.at(-1)?.[0]
  }
}

export class InboxWorld {
  readonly folder = mkdtempSync(join(tmpdir(), 'mcp-event-inbox-'))
  readonly path = mcpEventStoreFile(this.folder)
  /** Who the host is signed in as; null is signed out. */
  signedIn: { token: string; principalKey: string } | null = {
    token: 'token-a',
    principalKey: 'account-a'
  }
  readonly resolved: ('open' | 'refresh')[] = []
  /** Runs before each resolve, to change what it finds or when. */
  onResolve: ((reason: 'open' | 'refresh', signal: AbortSignal) => void | Promise<void>) | null =
    null
  /** How far this computer's clock has moved on from the server's. */
  aheadMs = 0
  timing: McpEventTiming = TEST_TIMING
  /** Where in its range each wait falls, from 0 to 1. */
  random: () => number = Math.random
  worker = inProcessWorker(handleBotsDbRequest)
  private client = new BotsDbWorkerClient(this.worker.factory)
  inbox = this.newInbox()

  private constructor(readonly server: EventServer) {}

  static async create(): Promise<InboxWorld> {
    return new InboxWorld(await EventServer.start())
  }

  get store(): McpEventStoreRemote {
    return this.client.mcpEvents(this.path)
  }

  /** The time as the inbox has it. */
  get now(): number {
    return Date.now() + this.aheadMs
  }

  /** Says who is signed in, as a server's owner does at each start. */
  async signIn(principalKey = 'account-a'): Promise<McpEventSource> {
    const source = await this.inbox.usePrincipal(SERVER, principalKey)
    if (!source) {
      throw new Error('The inbox took no sign-in.')
    }
    return source
  }

  /** Signed in, and the server switched on as its Owner would. */
  async enabledSource(principalKey?: string): Promise<McpEventSource> {
    const source = await this.signIn(principalKey)
    await this.inbox.setSourceEnabled(source, true)
    return { ...source, enabled: true }
  }

  /** Every event id in the file for a subscription, whoever may read it. */
  storedIds(subId: string): string[] {
    return this.stored('SELECT * FROM mcp_event_inbox WHERE sub_id = ? ORDER BY row_id', subId).map(
      (row) => (typeof row.event_id === 'string' ? row.event_id : 'gap')
    )
  }

  /** A subscription as the file has it, whoever may read it. */
  storedSubscription(subId: string): McpEventSubscription | null {
    const [row] = this.stored('SELECT * FROM mcp_event_subscriptions WHERE sub_id = ?', subId)
    return row ? mcpEventSubscriptionOf(row) : null
  }

  private stored(sql: string, subId: string): SqliteRow[] {
    const db = new SyncDatabase(this.path, { readonly: true })
    try {
      return db.prepare(sql).all(subId)
    } finally {
      db.close()
    }
  }

  acquire(
    source: McpEventSourceRef,
    consumer: RecordingConsumer,
    options: Partial<McpEventAcquire> = {}
  ): ReturnType<McpEventInbox['acquire']> {
    return this.inbox.acquire({
      source,
      eventName: EVENT_NAME,
      consumerId: consumer.consumerId,
      onRow: consumer.onRow,
      onStanding: consumer.onStanding,
      ...options
    })
  }

  /** Quits cleanly and starts again on the same file. */
  async restart(): Promise<void> {
    await this.inbox.stop()
    this.reopen()
  }

  /** Loses the process: nothing more is saved, and the file is as the last write left it. */
  async crash(): Promise<void> {
    this.worker.controls.crashesOn = () => true
    await this.inbox.stop().catch(() => undefined)
    this.reopen()
  }

  async dispose(): Promise<void> {
    await this.inbox.stop().catch(() => undefined)
    this.client.dispose()
    closeBotsDbStores()
    await this.server.close()
    rmSync(this.folder, { recursive: true, force: true })
  }

  private reopen(): void {
    this.client.dispose()
    closeBotsDbStores()
    this.worker = inProcessWorker(handleBotsDbRequest)
    this.client = new BotsDbWorkerClient(this.worker.factory)
    this.inbox = this.newInbox()
  }

  private newInbox(): McpEventInbox {
    const inbox = new McpEventInbox({
      store: () => this.store,
      openSession: (deps) => McpEventSession.open(deps),
      clientVersion: () => '0.0.0-test',
      timing: this.timing,
      now: () => this.now,
      random: () => this.random()
    })
    inbox.connectWith('mcp-server', (_source, reason, signal) => this.connection(reason, signal))
    return inbox
  }

  private async connection(
    reason: 'open' | 'refresh',
    signal: AbortSignal
  ): Promise<McpEventConnection | null> {
    this.resolved.push(reason)
    await this.onResolve?.(reason, signal)
    return (
      this.signedIn && {
        url: this.server.url,
        headers: { authorization: `Bearer ${this.signedIn.token}` },
        principalKey: this.signedIn.principalKey
      }
    )
  }
}

/** Polls until the check passes; events cross a real socket and a worker queue. */
export function eventually(check: () => void | Promise<void>): Promise<void> {
  return vi.waitFor(check, { timeout: 5_000, interval: 5 })
}

/** Long enough for anything that was going to happen to have happened. */
export function settle(ms = 120): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// The servers events come from, one row per server and principal. Only the principal signed in to a
// server now is ever read; the others' rows wait for their return.
import type SyncDatabase from '../sqlite/sync-database'
import { mcpEventSourceId } from './mcp-event-identity'
import { mcpEventSourceOf } from './mcp-event-store-rows'
import type { McpEventServerKey, McpEventSource, McpEventSourceRef } from './mcp-event-types'

/** What a connection found out: whether the server offers events, and why it could not be used. */
export type McpEventSourceFinding = {
  supported: boolean | null
  listedAt?: number
  error: string | null
}

export class McpEventSourceTable {
  constructor(private readonly db: SyncDatabase) {}

  /** Every principal is signed out until its server's owner says otherwise in this run. */
  signOutAll(): void {
    this.db.exec('UPDATE mcp_event_sources SET signed_in = 0 WHERE signed_in = 1')
  }

  /** Signs out every other principal of the server. */
  signOutOthers(server: McpEventServerKey, principalKey: string | null): void {
    this.db
      .prepare(
        `UPDATE mcp_event_sources SET signed_in = 0
         WHERE kind = ? AND server_id = ? AND signed_in = 1 AND principal_key IS NOT ?`
      )
      .run(server.kind, server.serverId, principalKey)
  }

  /** The principal's source, made switched off when it is new. Being signed in already is no new
   *  sign-in. */
  signIn(server: McpEventServerKey, principalKey: string): McpEventSource {
    const sourceId = mcpEventSourceId({ ...server, principalKey })
    this.db
      .prepare(
        `INSERT INTO mcp_event_sources
           (source_id, kind, server_id, principal_key, signed_in, generation)
         VALUES (?, ?, ?, ?, 1, 1)
         ON CONFLICT(source_id) DO UPDATE SET signed_in = 1, generation = generation + 1
           WHERE signed_in = 0`
      )
      .run(sourceId, server.kind, server.serverId, principalKey)
    const [source] = this.db
      .prepare('SELECT * FROM mcp_event_sources WHERE source_id = ?')
      .all(sourceId)
      .flatMap(mcpEventSourceOf)
    if (!source) {
      throw new Error('The event source could not be saved.')
    }
    return source
  }

  /** Null once the sign-in that gave the source has ended. */
  read({ sourceId, generation }: McpEventSourceRef): McpEventSource | null {
    return (
      this.db
        .prepare(
          `SELECT * FROM mcp_event_sources
           WHERE source_id = ? AND generation = ? AND signed_in = 1`
        )
        .all(sourceId, generation)
        .flatMap(mcpEventSourceOf)[0] ?? null
    )
  }

  list(): McpEventSource[] {
    return this.db
      .prepare('SELECT * FROM mcp_event_sources WHERE signed_in = 1 ORDER BY kind, server_id')
      .all()
      .flatMap(mcpEventSourceOf)
  }

  setEnabled(sourceId: string, enabled: boolean): void {
    this.db
      .prepare('UPDATE mcp_event_sources SET enabled = ? WHERE source_id = ?')
      .run(enabled ? 1 : 0, sourceId)
  }

  note(sourceId: string, found: McpEventSourceFinding): void {
    this.db
      .prepare(
        `UPDATE mcp_event_sources
         SET supported = COALESCE(?, supported), last_list_at = COALESCE(?, last_list_at),
           last_error = ?
         WHERE source_id = ?`
      )
      .run(
        found.supported === null ? null : Number(found.supported),
        found.listedAt ?? null,
        found.error,
        sourceId
      )
  }

  forgetFindings(sourceId: string): void {
    this.db
      .prepare(
        `UPDATE mcp_event_sources SET supported = NULL, last_list_at = NULL, last_error = NULL
         WHERE source_id = ?`
      )
      .run(sourceId)
  }
}

// How a source is reached: the address and credential come from whoever owns the server's sign-in, and
// are asked for again rather than kept, so a sign-out or a new token takes effect at once.
import type { McpServerConnection } from '../../shared/mcp-servers/mcp-servers'
import type { McpEventSource } from './mcp-event-types'

export type McpEventConnection = {
  url: string
  headers: Record<string, string>
  /** Whose credential this is now; events are taken only while it is the source's own principal. */
  principalKey: string
  /** The way this host reaches the server, such as through the app's proxy; absent is Node's own. */
  fetch?: typeof globalThis.fetch
}

/** Null while the server is off, removed, or signed out. `refresh` follows a refused credential. The
 *  signal says the answer is no longer wanted, such as after a sign-out; a late one is not used. */
export type McpEventConnectionResolver = (
  source: McpEventSource,
  reason: 'open' | 'refresh',
  signal: AbortSignal
) => Promise<McpEventConnection | null>

/** A server from the host's list, when it is reached over HTTP. One started by a command is not: its
 *  process would have to stay up for as long as anything waits for an event. */
export function mcpEventConnectionOf(
  server: McpServerConnection,
  principalKey: string
): McpEventConnection | null {
  return server.on && 'url' in server
    ? { url: server.url, headers: server.headers, principalKey }
    : null
}

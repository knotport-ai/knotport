// The host list's servers each chat actually got, after its agent's own same-named servers won, so
// its `/mcp` tray can show them as Knotport's and an edit to one it didn't get never restarts it.
import type {
  AgentSessionMcpKnotportServer,
  AgentSessionMcpResult
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { KNOTPORT_MCP_SOURCE } from '../../shared/agent-session/view/agent-session-mcp-server-presentation'
import type { SessionMcpTools } from './session-mcp-tools'
import { agentOwnMcpConfig } from './agent-own-mcp-server-names'
import { SIGN_IN_NEEDED } from '../bots/tool-relay/bot-tool-relay-sign-in-answer'

const delivered = new BoundedMap<string, ReadonlySet<string>>({ maxEntries: 2_000 })
/** Chats whose agent ignores a session's servers: no host-list edit is theirs. */
const ignoring = new BoundedMap<string, true>({ maxEntries: 2_000 })

/**
 * Which host-list servers the chat got at its last launch: `'ignored'` when its agent took none
 * whatever the list said, undefined when not known (a launch read the bound pushed out). Read with
 * its launch record, so the two stay in the bound together.
 */
export function sessionHostMcpDelivered(
  sessionId: string
): ReadonlySet<string> | 'ignored' | undefined {
  const names = delivered.get(sessionId)
  return ignoring.get(sessionId) ? 'ignored' : names
}

/** The chat's agent takes none of the host list's servers this launch (managed settings refuse
 *  them, or it ignores a session's servers), so no edit to the list is the chat's. */
export function noteSessionIgnoresHostMcp(sessionId: string, ignores: boolean): void {
  if (ignores) {
    ignoring.set(sessionId, true)
  } else {
    ignoring.delete(sessionId)
  }
}

/**
 * `tools` without the host list's servers the agent's own config already names (`ownNames` reads
 * them, only when there are any), which would merge into or shadow its own; its own runs instead.
 * What's left is noted as the session's, for its tray.
 */
export async function deliverHostMcpServers(
  sessionId: string,
  agent: string,
  tools: SessionMcpTools,
  ownNames: () => Promise<
    readonly string[] | { own: readonly string[]; bridged?: readonly string[] }
  >
): Promise<SessionMcpTools> {
  if (tools.hostNames.size === 0) {
    delivered.set(sessionId, tools.hostNames)
    return tools
  }
  // Under strict MCP isolation (default for Bots), global agent configs are ignored at launch,
  // so deliver the bot's exact allowlisted host MCP servers without letting global configs shadow them.
  if (tools.strictMcpConfig) {
    delivered.set(sessionId, new Set(tools.hostNames))
    return tools
  }
  const read = await ownNames()
  const own = 'own' in read ? read.own : read
  const ownSet = new Set(own)
  // Bridged host servers reach the agent via Knotport's entries in its own file, so they stay out of
  // session launch args while still counting as delivered by Knotport for change/restart tracking.
  const bridged =
    'own' in read
      ? (read.bridged ?? []).filter((name) => tools.hostNames.has(name) && !ownSet.has(name))
      : []
  const { tools: kept, skipped } = tools.beside([...own, ...bridged])
  const shadowed = skipped.filter((name) => ownSet.has(name))
  if (shadowed.length > 0) {
    console.warn(
      `[mcp-servers] ${agent}'s own settings already have ${shadowed.join(', ')}; this session uses those instead of Knotport's`
    )
  }
  delivered.set(sessionId, new Set([...kept.hostNames, ...bridged]))
  return kept
}

/** The delivered host server names for `sessionId` without refreshing LRU order. */
export function peekSessionHostMcpDelivered(sessionId: string): ReadonlySet<string> | undefined {
  return delivered.peek(sessionId)
}

/** The agent's answer with the servers this session got from the host's list under Knotport's group. */
export function withKnotportMcpSource(
  sessionId: string,
  result: AgentSessionMcpResult,
  knotportByName?: ReadonlyMap<string, AgentSessionMcpKnotportServer>
): AgentSessionMcpResult {
  const names = delivered.peek(sessionId)
  if (result.status !== 'ok' || !names) {
    return result
  }
  return {
    ...result,
    servers: result.servers.map((server) => {
      if (!names.has(server.name)) {
        return server
      }
      const knotport = knotportByName?.get(server.name)
      const tagged = {
        ...server,
        source: KNOTPORT_MCP_SOURCE,
        ...(knotport ? { knotport, ...(knotport.signsIn ? { canSignIn: false } : {}) } : {})
      }
      // Agents report the relay's "sign in" answer as a failed connect; Knotport signs in, not the agent.
      return server.status === 'failed' && server.error?.includes(SIGN_IN_NEEDED)
        ? {
            ...tagged,
            status: 'needs-auth',
            error: null,
            canSignIn: false
          }
        : tagged
    })
  }
}

/** Knotport's rows, the agent's or the ones Knotport lists for it, marked when Knotport removed or changed them since launch. */
export function withKnotportMcpChanges(
  result: AgentSessionMcpResult,
  changes: ReadonlyMap<string, 'removed' | 'changed'> | undefined
): AgentSessionMcpResult {
  if (result.status !== 'ok' || !changes || changes.size === 0) {
    return result
  }
  return {
    ...result,
    servers: result.servers.map((server) => {
      const change = server.source === KNOTPORT_MCP_SOURCE ? changes.get(server.name) : undefined
      return change ? { ...server, knotportChange: change } : server
    })
  }
}

/** A reconnect to a Knotport server the list no longer has would only fail again: say why instead. */
export function refuseRemovedKnotportReconnect(
  sessionId: string,
  server: string,
  changes: ReadonlyMap<string, 'removed' | 'changed'>
): AgentSessionMcpResult | null {
  return changes.get(server) === 'removed' && delivered.peek(sessionId)?.has(server)
    ? {
        status: 'failed',
        message: 'Knotport removed this server. Your next message restarts the chat without it.'
      }
    : null
}

/**
 * The launch's servers (`basis.toolServers()`) beside the ones `agent`'s own config files name in
 * `cwd`, and `also`. `hostOff`: the agent ignores a session's servers, so none of the host list's.
 */
export async function deliverHostMcpServersBesideConfig(
  basis: { record: { sessionId: string }; toolServers(relays?: boolean): Promise<SessionMcpTools> },
  agent: string,
  launch: {
    env: NodeJS.ProcessEnv
    cwd: string
    also?: readonly string[]
    hostOff?: boolean
    /** The agent runs under the terminal daemon. */
    relays?: boolean
  }
): Promise<SessionMcpTools> {
  const tools = await basis.toolServers(launch.relays === true)
  noteSessionIgnoresHostMcp(basis.record.sessionId, launch.hostOff === true)
  const offered = launch.hostOff ? tools.beside(tools.hostNames).tools : tools
  return deliverHostMcpServers(basis.record.sessionId, agent, offered, async () => {
    const config = await agentOwnMcpConfig(agent, launch.env, launch.cwd)
    return { own: [...(launch.also ?? []), ...config.names], bridged: config.bridged }
  })
}

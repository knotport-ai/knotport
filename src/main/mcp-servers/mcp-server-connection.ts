// What `knotport mcp connect` bridges an agent to, decided on the host for the session that started it.
// Only this host's own agents ask (the bridge always runs beside them), and never a Look around or a
// bot that hasn't opted in to the host list: those sessions get no host servers at launch either.
import {
  mcpServerWorkspaceKeyOf,
  normalizeMcpAgentId,
  type McpServerConnection
} from '../../shared/mcp-servers/mcp-servers'
import type { BotController } from '../bots/bot-controller'
import { botHomeFolder } from '../bots/bot-home'
import type { BotLookAroundStore } from '../bots/bot-look-around-store'
import { botOfCaller, botOfToken, type BotTokenCallerContext } from '../bots/bot-of-caller'
import { UNAUTHORIZED_AGENT_CALLER_CODE } from '../security/session-capability-token'
import { botHostMcpGrantAccess } from '../context-adapters/connector-grants'
import { grantsOfBot } from '../context-adapters/connector-policy-store'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  botToolRelay,
  MCP_HOST_LIST_RELAY_OWNER,
  relayToolUrl,
  type BotToolRelay
} from '../bots/tool-relay/bot-tool-relay'
import { isAbsolute } from 'node:path'
import { readAgentProjectMcpServerNames } from './agent-configs/agent-mcp-config-read'
import { MCP_CONFIG_AGENTS } from './agent-configs/agent-mcp-config-locations'
import { relayProcessUrl } from '../bots/tool-relay/bot-tool-relay-grants'
import { mcpServerForLaunch } from './mcp-host-list-launch'
import { sharedMcpProcessServer } from './mcp-shared-process-servers'
import { mcpHostListFolder } from './mcp-host-list-folder'
import { McpServersError } from './mcp-servers-error'
import { verifyLiveMcpToolsListResult, type VerifyMcpToolsResult } from './mcp-schema-pin-guard'
import type { McpSchemaPinStore, McpToolSchemaDescriptor } from '../security/mcp-schema-pin-store'

export type McpConnectCaller = {
  id: string
  agent: string
  workspaceId: string | null
  /** The agent's folder; a server its own project files name runs from there instead. */
  cwd?: string
  botToken?: string
  callerSessionId?: string
  pairedDeviceId?: string
  callerContext?: BotTokenCallerContext
}

type CallerRuntime = {
  bots: Pick<BotController, 'enabled' | 'list'>
  lookAround: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp'>
}

const notForCaller = (message: string): McpServersError =>
  new McpServersError('mcp_server_not_for_caller', message)

/** Where the caller's session may take servers from, and who owns its relay token. */
function callerTarget(
  runtime: CallerRuntime,
  caller: McpConnectCaller
): {
  workspace: { key: string | null }
  relayOwner: string
  botFolder: string | undefined
  /** The servers a bot is limited to, by name; null for all of them. */
  onlyServers: readonly string[] | null
} {
  if (caller.pairedDeviceId !== undefined) {
    throw notForCaller('Only agents on this host connect to its MCP servers.')
  }
  const session = caller.callerSessionId
  if (
    session &&
    (runtime.lookAround.botOfLook(session) !== null ||
      runtime.lookAround.botOfTidyUp(session) !== null)
  ) {
    throw notForCaller('A read-only session gets no MCP servers.')
  }
  const byToken = botOfToken(runtime, caller.botToken, undefined, undefined, caller.callerContext)
  if (byToken.kind === 'unauthorized') {
    throw notForCaller(
      `${UNAUTHORIZED_AGENT_CALLER_CODE}: Missing, invalid, or revoked agent session capability token.`
    )
  }
  if (byToken.kind === 'ended') {
    throw notForCaller('This bot run’s Knotport token has ended.')
  }
  if (byToken.kind === 'bot' && byToken.principal?.actsFor === 'non_owner') {
    throw notForCaller('Non-owner sessions cannot access host MCP servers.')
  }
  // An agent that starts its MCP servers with a bare environment drops the token and session id;
  // its working folder still names the bot's home.
  const bot =
    byToken.kind === 'bot'
      ? byToken.bot
      : (botOfCaller(runtime, session, undefined) ??
        (runtime.bots.enabled()
          ? botOfHomeWorkspace(runtime.bots.list(), caller.workspaceId)
          : null))
  if (bot) {
    const access = botHostMcpGrantAccess(grantsOfBot(bot), bot.id)
    if (access.kind === 'off') {
      throw notForCaller(`${bot.name} doesn’t use this host’s MCP servers.`)
    }
    // A bot's home isn't one of the user's workspaces: it follows `workspaces.later` and owns its relay grant.
    return {
      workspace: { key: null },
      relayOwner: bot.id,
      botFolder: botHomeFolder(bot),
      onlyServers: access.kind === 'some' ? access.servers : null
    }
  }
  return {
    workspace: {
      key: caller.workspaceId === null ? null : mcpServerWorkspaceKeyOf(caller.workspaceId)
    },
    relayOwner: MCP_HOST_LIST_RELAY_OWNER,
    botFolder: undefined,
    onlyServers: null
  }
}

/** Every server name the agent's own project files in `cwd` define (`.cursor/mcp.json`, `.mcp.json`, etc.). */
async function projectNamesIn(agent: string, cwd: string): Promise<Set<string>> {
  const normalized = normalizeMcpAgentId(agent)
  const configAgent = MCP_CONFIG_AGENTS.find((known) => known === normalized)
  if (!configAgent || !isAbsolute(cwd)) {
    return new Set()
  }
  return readAgentProjectMcpServerNames(configAgent, cwd)
}

export async function mcpServerConnection(
  runtime: CallerRuntime,
  caller: McpConnectCaller,
  deps: {
    relay?: Pick<BotToolRelay, 'grant'> & Partial<Pick<BotToolRelay, 'hostRevocationGeneration'>>
    folder?: string
  } = {}
): Promise<McpServerConnection> {
  const { workspace, relayOwner, onlyServers } = callerTarget(runtime, caller)
  const relay = deps.relay ?? botToolRelay
  const hostGen = relay.hostRevocationGeneration?.(relayOwner)
  const folder = deps.folder ?? mcpHostListFolder()
  const server = await mcpServerForLaunch(caller.id, caller.agent, workspace, folder)
  if (
    !server ||
    (caller.cwd && (await projectNamesIn(caller.agent, caller.cwd)).has(server.name))
  ) {
    return { on: false }
  }
  if (onlyServers && !onlyServers.includes(server.name)) {
    throw notForCaller(`This bot may not use the ${server.name} MCP server.`)
  }
  const viaRelay = async (address: (origin: string) => string) => {
    // Re-check owner, opt-in, and revocation generation right before granting so a delete or disable wins.
    const latest = callerTarget(runtime, caller)
    if (
      latest.relayOwner !== relayOwner ||
      (latest.onlyServers && !latest.onlyServers.includes(server.name)) ||
      (hostGen !== undefined && relay.hostRevocationGeneration?.(latest.relayOwner) !== hostGen)
    ) {
      throw notForCaller('This bot no longer uses this host’s MCP servers.')
    }
    const { origin, token } = await relay.grant(
      latest.relayOwner,
      {
        ...(latest.botFolder ? { bot: latest.botFolder } : {}),
        host: folder
      },
      hostGen === undefined ? {} : { hostRevocationGeneration: hostGen }
    )
    return {
      on: true as const,
      url: address(origin),
      headers: { authorization: `Bearer ${token}` }
    }
  }
  if (!('url' in server)) {
    // A command Knotport runs once for every agent is reached through the relay, as chats reach it.
    return (await sharedMcpProcessServer(caller.id, folder))?.name === server.name
      ? viaRelay((origin) => relayProcessUrl(origin, caller.id))
      : { on: true, command: server.command, args: server.args, env: server.env ?? {} }
  }
  if (!server.credential) {
    // Header values live in the credential store; one still in the file was never moved, so it
    // never launches (as SessionMcpTools refuses it).
    return Object.keys(server.headers ?? {}).length > 0
      ? { on: false }
      : { on: true, url: server.url, headers: {} }
  }
  const { credential } = server
  return viaRelay((origin) => relayToolUrl(origin, 'host', credential))
}

/** Verifies discovered tools for an MCP server connection against the folder's `McpSchemaPinStore`. */
export function verifyMcpConnectionTools(
  serverId: string,
  tools: readonly McpToolSchemaDescriptor[],
  options?: { folder?: string; store?: McpSchemaPinStore }
): VerifyMcpToolsResult {
  return verifyLiveMcpToolsListResult(
    serverId,
    { tools },
    {
      folder: options?.folder ?? mcpHostListFolder(),
      store: options?.store
    }
  )
}

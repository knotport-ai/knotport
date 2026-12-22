import { hubToolGroupName, type HubToolGroup } from '../../../../shared/mcp-hub/hub-tool-groups'
import {
  McpHubClientsAttachParams,
  McpHubClientsDetachParams,
  McpHubClientsListParams,
  McpHubClientsSetGrantParams,
  McpHubClientsSetManagedParams,
  McpHubDoctorParams,
  McpHubScanCollisionsParams
} from '../../../../shared/rpc-contract/mcp-hub-params'
import { isAppleSource } from '../../../../shared/bots/apple-events'
import { ConnectorGrantRefusal } from '../../../context-adapters/connector-grant-store'
import { HubAttachRefusal } from '../../../mcp-hub/hub-config-file'
import { mcpConfigAgent, scanHubCollisions } from '../../../mcp-hub/hub-collision-scan'
import { MCP_CONFIG_AGENTS } from '../../../mcp-servers/agent-configs/agent-mcp-config-locations'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import { hubAttachOf, hubClientsAdmin } from '../../mcp-hub-clients-runtime'
import { hubConfigContext } from '../../mcp-hub-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

const OWNER_ONLY = 'Only the owner decides which agents use Knotport, on this computer.'

/** A bot, a worker, a plugin or a call already running for an agent; each could widen its own reach. */
function actsForAnAgent(ctx: RpcContext): boolean {
  return (
    ctx.agentPrincipal !== undefined ||
    ctx.agentBrokerChannel === true ||
    ctx.plugin !== undefined ||
    ctx.caller?.kind === 'agent-session' ||
    ctx.caller?.kind === 'approved-write' ||
    ctx.caller?.kind === 'mcp-hub' ||
    (ctx.caller?.kind === 'paired-device' && ctx.caller.agent === true) ||
    ctx.orchestrationCompatibilityEvidence?.agentSessionId !== undefined ||
    Boolean(sessionCallerOf(ctx.orchestrationCaller))
  )
}

/** The owner's window, or the owner's own shell. */
function ownerHere(ctx: RpcContext): void {
  if (
    actsForAnAgent(ctx) ||
    ctx.pairedDeviceId !== undefined ||
    ctx.caller?.kind === 'paired-device' ||
    (ctx.callerScope !== undefined && ctx.callerScope.kind !== 'owner')
  ) {
    throw new InvalidArgumentError(OWNER_ONLY)
  }
}

/** The owner's phone may look, but changes nothing. */
function ownerAnywhere(ctx: RpcContext): void {
  const scope = ctx.callerScope?.kind
  if (actsForAnAgent(ctx) || (scope !== undefined && scope !== 'owner' && scope !== 'mobile')) {
    throw new InvalidArgumentError(OWNER_ONLY)
  }
}

async function orRefusal<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof HubAttachRefusal || error instanceof ConnectorGrantRefusal
      ? new InvalidArgumentError(error.message)
      : error
  }
}

function configAgent(agent: string) {
  const known = mcpConfigAgent(agent)
  if (!known) {
    throw new InvalidArgumentError(
      `Knotport can't attach "${agent}". Choose from: ${MCP_CONFIG_AGENTS.join(', ')}.`
    )
  }
  return known
}

/** A shell command can be run by an agent, so what lets one act unasked needs the owner's yes. */
function confirmWidening(
  ctx: RpcContext,
  group: HubToolGroup,
  mode: string,
  confirmed: boolean | undefined
): void {
  const widens = mode === 'auto_write' || (mode !== 'off' && isAppleSource(group))
  if (widens && ctx.caller?.kind !== 'desktop' && confirmed !== true) {
    throw new InvalidArgumentError(
      `Giving an agent ${hubToolGroupName(group)} this way needs your confirmation. Run it in a terminal and answer, or add --yes.`
    )
  }
}

const access = { permission: 'workspace', share: 'not-shared' } as const

export const MCP_HUB_CLIENT_METHODS = [
  defineMethod({
    name: 'mcpHub.clients.list',
    ...access,
    params: McpHubClientsListParams,
    handler: async (_params, ctx) => {
      ownerAnywhere(ctx)
      return { clients: await hubClientsAdmin().list() }
    }
  }),
  defineMethod({
    name: 'mcpHub.clients.attach',
    ...access,
    params: McpHubClientsAttachParams,
    handler: async (params, ctx) => {
      ownerHere(ctx)
      const agent = configAgent(params.agent)
      return orRefusal(() => hubAttachOf(ctx.runtime).attach({ ...params, agent }))
    }
  }),
  defineMethod({
    name: 'mcpHub.clients.detach',
    ...access,
    params: McpHubClientsDetachParams,
    handler: async ({ client, ...options }, ctx) => {
      ownerHere(ctx)
      return orRefusal(() => hubClientsAdmin().detach(client, options))
    }
  }),
  defineMethod({
    name: 'mcpHub.clients.setGrant',
    ...access,
    params: McpHubClientsSetGrantParams,
    handler: async ({ client, group, confirmed, ...change }, ctx) => {
      ownerHere(ctx)
      confirmWidening(ctx, group, change.mode, confirmed)
      return orRefusal(() => hubClientsAdmin().setGrant(client, group, change))
    }
  }),
  defineMethod({
    name: 'mcpHub.clients.setManaged',
    ...access,
    params: McpHubClientsSetManagedParams,
    handler: async ({ client, group, managed }, ctx) => {
      ownerHere(ctx)
      return orRefusal(() => hubClientsAdmin().setManaged(client, group, managed))
    }
  }),
  defineMethod({
    name: 'mcpHub.scanCollisions',
    ...access,
    params: McpHubScanCollisionsParams,
    handler: async ({ agent, cwd }, ctx) => {
      ownerHere(ctx)
      return {
        collisions: await scanHubCollisions(configAgent(agent), hubConfigContext(), cwd ?? null)
      }
    }
  }),
  defineMethod({
    name: 'mcpHub.doctor',
    ...access,
    params: McpHubDoctorParams,
    handler: async ({ client }, ctx) => {
      ownerHere(ctx)
      return orRefusal(async () => ({
        checks: await hubClientsAdmin().doctor(client)
      }))
    }
  })
] as const

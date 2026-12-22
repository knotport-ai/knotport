import {
  McpHubApprovalStatusParams,
  McpHubCallToolParams,
  McpHubListToolsParams
} from '../../../../shared/rpc-contract/mcp-hub-params'
import { mcpHubOf } from '../../mcp-hub-runtime'
import { MCP_HUB_DISCOVERED_METHODS } from './mcp-hub-discovered'
import { MCP_HUB_CLIENT_METHODS } from './mcp-hub-clients'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

/** The client's token is what allows a call; it opens the hub on this computer and nowhere else. */
function onThisComputerOnly(ctx: RpcContext): void {
  if (
    ctx.pairedDeviceId !== undefined ||
    (ctx.callerScope !== undefined && ctx.callerScope.kind !== 'owner') ||
    ctx.agentBrokerChannel === true ||
    ctx.agentPrincipal !== undefined ||
    ctx.plugin !== undefined ||
    ctx.caller?.kind === 'approved-write' ||
    ctx.caller?.kind === 'mcp-hub'
  ) {
    throw new InvalidArgumentError('Knotport MCP clients connect on this computer only.')
  }
}

const access = { permission: 'workspace', share: 'not-shared' } as const

export const MCP_HUB_METHODS = [
  defineMethod({
    name: 'mcpHub.listTools',
    ...access,
    params: McpHubListToolsParams,
    handler: async ({ clientToken, cwd }, ctx) => {
      onThisComputerOnly(ctx)
      return { tools: await mcpHubOf(ctx.runtime).listTools(clientToken, cwd ?? null) }
    }
  }),
  defineMethod({
    name: 'mcpHub.callTool',
    ...access,
    params: McpHubCallToolParams,
    handler: async (params, ctx) => {
      onThisComputerOnly(ctx)
      return mcpHubOf(ctx.runtime).callTool(params, ctx.signal)
    }
  }),
  defineMethod({
    name: 'mcpHub.approvalStatus',
    ...access,
    params: McpHubApprovalStatusParams,
    handler: async (params, ctx) => {
      onThisComputerOnly(ctx)
      return mcpHubOf(ctx.runtime).approvalStatus(params, ctx.signal)
    }
  }),
  ...MCP_HUB_CLIENT_METHODS,
  ...MCP_HUB_DISCOVERED_METHODS
] as const

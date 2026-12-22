import {
  McpHubApprovalStatusParams,
  McpHubCallToolParams,
  McpHubListToolsParams
} from '../../../../shared/rpc-contract/mcp-hub-params'
import { mcpHubOf } from '../../mcp-hub-runtime'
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
    handler: async ({ clientToken }, ctx) => {
      onThisComputerOnly(ctx)
      return { tools: await mcpHubOf(ctx.runtime).listTools(clientToken) }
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
  })
] as const

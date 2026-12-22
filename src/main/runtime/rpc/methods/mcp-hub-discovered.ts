// The agents' own MCP servers, listed for the owner and shared with other agents and bots through
// Knotport. No method here writes to an agent's file.
import {
  ConnectionsReadParams,
  McpDiscoveredShareParams
} from '../../../../shared/rpc-contract/connections-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { advanceBotToolsEpoch } from '../../../bots/bot-tools-revision'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import { hostCopyOf, reachAfter } from '../../../connections/discovered-mcp-servers'
import {
  connectionsDiscoveredMcp,
  discoveredServers,
  hostMcpServers,
  shareCandidate
} from '../../connections-runtime'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { hubClientsAdmin } from '../../mcp-hub-clients-runtime'
import { defineMethod, InvalidArgumentError } from '../core'
import { ownerWindowOnly } from './mcp-hub-caller-gates'
import { onHost } from './mcp-servers'
import { copyAgentMcpServer, importAgentMcpServer } from './mcp-servers-import'

const access = { permission: 'workspace', share: 'not-shared' } as const

/** A bot's servers live on its record, and its running chats take a change on their next turn. */
async function setBotServers(
  runtime: KnotportRuntimeService,
  botId: string,
  names: readonly string[]
): Promise<void> {
  const before = runtime.bots.list().find((bot) => bot.id === botId)
  const bot = await runtime.bots.update(botId, () => ({
    allowedMcpServers: names.length > 0 ? [...names] : undefined,
    hostMcpServers: undefined
  }))
  const home = botHomeFolder(bot)
  advanceBotToolsEpoch(home)
  const lost =
    before?.hostMcpServers === true ||
    before?.allowedMcpServers?.some((name) => !names.includes(name)) === true
  if (lost) {
    await botToolRelay.revokeHostMcp(botId, home)
  }
}

export const MCP_HUB_DISCOVERED_METHODS = [
  defineMethod({
    name: 'mcpHub.discovered.list',
    ...access,
    params: ConnectionsReadParams,
    handler: async (_params, ctx) => {
      ownerWindowOnly(ctx)
      return connectionsDiscoveredMcp(ctx.runtime)
    }
  }),
  defineMethod({
    name: 'mcpHub.discovered.share',
    ...access,
    params: McpDiscoveredShareParams,
    handler: async ({ key, target, on }, ctx) => {
      ownerWindowOnly(ctx)
      const { runtime } = ctx
      const listed = await connectionsDiscoveredMcp(runtime)
      const row = listed.servers.find((server) => server.key === key)
      const chosen = row?.targets.find(({ kind, id }) => kind === target.kind && id === target.id)
      if (!row || !chosen) {
        throw new InvalidArgumentError('That server or agent changed. Rescan and try again.')
      }
      if (on && chosen.blocked) {
        throw new InvalidArgumentError(
          chosen.blocked === 'own'
            ? `${chosen.label} already has its own "${row.name}".`
            : `"${row.name}" is limited to ${row.projectNames.join(', ')}, so ${chosen.label} can't use it.`
        )
      }
      const found = (await discoveredServers(runtime)).find((server) => server.row.key === key)
      let copy = found && hostCopyOf(found.server, await hostMcpServers())
      if (!copy && on) {
        // Its agent keeps its entry; Knotport gets a copy under the same limits.
        const { server } = await onHost(
          ctx,
          () => importAgentMcpServer(ctx, { key }, copyAgentMcpServer),
          'written'
        )
        copy = (await hostMcpServers()).find(({ name }) => name === server.name)
      }
      const candidate = await shareCandidate(runtime, target)
      if (copy && candidate) {
        const names = reachAfter(candidate.reaches, copy.name, on, await hostMcpServers())
        if (target.kind === 'bot') {
          await setBotServers(runtime, target.id, names)
        } else {
          const kept = (
            await hubClientsAdmin().view(hubClientsAdmin().find(target.id))
          ).groups.find(({ group }) => group === 'host_mcp')?.mode
          await hubClientsAdmin().setGrant(target.id, 'host_mcp', {
            mode: names.length === 0 ? 'off' : kept && kept !== 'off' ? kept : 'ask_on_write',
            mcpServers: names
          })
        }
      }
      return connectionsDiscoveredMcp(runtime)
    }
  })
] as const

// The host's own MCP list and connections, as the hub's proxy uses them.
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { HubHostMcpProxy } from '../mcp-hub/hub-host-mcp-proxy'
import { agentOwnMcpConfig } from '../mcp-servers/agent-own-mcp-server-names'
import { mcpServerEntriesForLaunch } from '../mcp-servers/mcp-host-list-launch'
import { mcpServerConnection, verifyMcpConnectionTools } from '../mcp-servers/mcp-server-connection'
import type { KnotportRuntimeService } from './knotport-runtime'

const proxies = new WeakMap<KnotportRuntimeService, HubHostMcpProxy>()

export function hubHostMcpOf(runtime: KnotportRuntimeService): HubHostMcpProxy {
  const known = proxies.get(runtime)
  if (known) {
    return known
  }
  const proxy = new HubHostMcpProxy({
    servers: async (agent) => (await mcpServerEntriesForLaunch(agent, { key: null })).entries,
    ownNames: async (agent) => {
      const { names, bridged } = await agentOwnMcpConfig(agent, process.env, null)
      return [...names, ...bridged]
    },
    connection: (id, agent) => mcpServerConnection(runtime, { id, agent, workspaceId: null }),
    open: async (name, server) => {
      const { openHubUpstream } = await import('../mcp-hub/hub-upstream-connection.js')
      return openHubUpstream(name, server, getAppEnvironment().getVersion())
    },
    verify: (serverId, tools) => void verifyMcpConnectionTools(serverId, tools)
  })
  proxies.set(runtime, proxy)
  return proxy
}

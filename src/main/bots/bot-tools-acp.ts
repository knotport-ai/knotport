// An ACP agent's bot tools reach it as the `mcpServers` of the session it opens or reopens, sent over
// stdin, so they need no folder trust or config file, and a session started anywhere else never sees them.
import type { McpServer } from '../acp/generated/acp-protocol.generated'
import { acpMcpServer, withAbsoluteMcpCommands } from '../acp/launch/acp-mcp-server'
import { wrapAntigravityAcpMcpServers } from '../antigravity/antigravity-acp-mcp-servers'
import type { SessionMcpTools } from '../mcp-servers/session-mcp-tools'
import { mcpServerSetKey } from '../mcp-servers/mcp-server-set-key'

export function acpBotMcpServers(tools: SessionMcpTools): McpServer[] {
  return tools.servers.map(acpMcpServer)
}

/** A launch's servers: Knotport's (none when its tools are off) beside the agent's own, Knotport's winning
 *  a shared name. `toolsKey` keys only Knotport's; none when the agent's own couldn't be read (`ownRead`
 *  false: their names decide which of Knotport's it gets), so no launch compares an unknown set. */
export async function acpLaunchServers(
  tools: SessionMcpTools,
  own: readonly McpServer[],
  toolsOff: unknown,
  ownRead: boolean,
  launchContext?: {
    agent: string
    dataDirectory: string
    /** `AcpLaunchSpec.absoluteMcpCommands`: the child environment and session folder each stdio
     *  command is resolved from. */
    absoluteCommandsIn?: { env: Readonly<Record<string, string>>; cwd: string }
  }
): Promise<{ mcpServers: McpServer[]; toolsKey?: string }> {
  const rawKnotport = toolsOff ? [] : acpBotMcpServers(tools)
  const knotport = launchContext
    ? await wrapAntigravityAcpMcpServers(
        launchContext.agent,
        rawKnotport,
        launchContext.dataDirectory,
        {
          botId: tools.botId
        }
      )
    : rawKnotport
  const knotportNames = new Set(rawKnotport.map((bot) => bot.name))
  const servers = [...knotport, ...own.filter((one) => !knotportNames.has(one.name))]
  const absolute = launchContext?.absoluteCommandsIn
  const mcpServers = absolute
    ? await withAbsoluteMcpCommands(servers, absolute.env, absolute.cwd)
    : servers
  // The names as stored, so a PATH change alone never reads as different tools.
  return { mcpServers, ...(ownRead ? { toolsKey: await mcpServerSetKey(knotport) } : {}) }
}

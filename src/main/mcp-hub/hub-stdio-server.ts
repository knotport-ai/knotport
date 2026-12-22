// The CLI reaches the MCP SDK only through this module, whose build bundles it in: the packaged CLI
// has no copy of its own to resolve.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { waitForShutdown } from '../mcp-servers/agent-files/mcp-http-bridge-protocol'
import { serveHub, type HubEndpoint } from './hub-mcp-server'

/** Serves the agent on this process's stdio until it closes. `started` gets a way to tell the agent
 *  that the tools changed, and returns what stops it. */
export async function serveHubOverStdio(
  endpoint: HubEndpoint,
  version: string,
  started: (toolsChanged: () => Promise<void>) => () => void
): Promise<void> {
  const transport = new StdioServerTransport()
  serveHub(transport, endpoint, version)
  const ended = waitForShutdown()
  await transport.start()
  const stop = started(() =>
    transport.send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
  )
  await ended
  stop()
  await transport.close()
}

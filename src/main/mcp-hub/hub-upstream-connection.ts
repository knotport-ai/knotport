// The hub's own MCP connection to one of the host's servers. The server's address, headers and
// process stay here; an agent only ever sees what a tool answered.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { spawnProcess } from '@knotport/process-host'
import {
  forceTerminateProcessTree,
  signalProcessTree
} from '@knotport/process-host/process-tree-termination'
import {
  HUB_UPSTREAM_CALL_TIMEOUT_MS,
  HUB_UPSTREAM_START_TIMEOUT_MS
} from '../../shared/mcp-hub/hub-defaults'
import type { McpServerConnection } from '../../shared/mcp-servers/mcp-servers'
import {
  ChildStdioMcpTransport,
  logChildStderr
} from '../mcp-servers/shared-process/child-stdio-mcp-transport'
import { mcpCommandLaunch } from '../mcp-servers/shared-process/shared-mcp-processes'

const STOP_GRACE_MS = 2_000
/** A server that keeps answering "there is more" stops being asked. */
const MAX_TOOL_PAGES = 20

export type HubUpstream = {
  tools: () => Promise<Tool[]>
  call: (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  close: () => void
  closed: () => boolean
}

type Started = { transport: Transport; stop: () => void }

async function startCommand(
  name: string,
  server: Extract<McpServerConnection, { command: string }>
): Promise<Started> {
  const launch = await mcpCommandLaunch({
    name,
    command: server.command,
    args: server.args,
    env: server.env
  })
  const child = spawnProcess({
    ...launch,
    stdio: 'pipe',
    // Its own process group on POSIX, so stopping it takes `npx`'s children too.
    detached: process.platform !== 'win32',
    timeoutMs: null
  })
  logChildStderr(name, child)
  child.once('error', (error) => {
    console.warn(`[mcp] ${name} failed to start for the hub`, error)
  })
  return {
    transport: new ChildStdioMcpTransport(child),
    stop: () => {
      void signalProcessTree(child, 'SIGTERM')
      setTimeout(() => void forceTerminateProcessTree(child), STOP_GRACE_MS).unref()
    }
  }
}

export async function openHubUpstream(
  name: string,
  server: Exclude<McpServerConnection, { on: false }>,
  version: string
): Promise<HubUpstream> {
  const { transport, stop }: Started =
    'url' in server
      ? {
          transport: new StreamableHTTPClientTransport(new URL(server.url), {
            requestInit: { headers: server.headers }
          }),
          stop: () => undefined
        }
      : await startCommand(name, server)
  const client = new Client({ name: 'knotport', version })
  let ended = false
  const close = (): void => {
    if (!ended) {
      ended = true
      void client.close().catch(() => undefined)
      stop()
    }
  }
  client.onclose = close
  try {
    await client.connect(transport, { timeout: HUB_UPSTREAM_START_TIMEOUT_MS })
  } catch (error) {
    close()
    throw error
  }
  return {
    tools: async () => {
      const tools: Tool[] = []
      let cursor: string | undefined
      for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
        const listed = await client.listTools(cursor ? { cursor } : {}, {
          timeout: HUB_UPSTREAM_START_TIMEOUT_MS
        })
        tools.push(...listed.tools)
        cursor = listed.nextCursor
        if (!cursor) {
          break
        }
      }
      return tools
    },
    call: (tool, args, signal) =>
      client.callTool({ name: tool, arguments: args }, undefined, {
        timeout: HUB_UPSTREAM_CALL_TIMEOUT_MS,
        ...(signal ? { signal } : {})
      }),
    close,
    closed: () => ended
  }
}

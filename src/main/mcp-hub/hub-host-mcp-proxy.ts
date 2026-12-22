// The host's other MCP servers behind one grant: each allowed server's tools as `<server>__<tool>`,
// checked against the tool list the owner's agents already trust, and never the server's address or key.
import { createHash } from 'node:crypto'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { HUB_UPSTREAM_IDLE_MS } from '../../shared/mcp-hub/hub-defaults'
import type { HubListedTool } from '../../shared/mcp-hub/hub-tool-result'
import type { McpServerConnection } from '../../shared/mcp-servers/mcp-servers'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { ConnectorGrant } from '../context-adapters/connector-grant-row'
import type { McpLaunchEntry } from '../mcp-servers/mcp-host-list-launch'
import type { ExternalClient } from './external-client-store'
import type { HubHostMcp, HubHostMcpCall } from './hub-host-mcp-contract'
import type { HubUpstream } from './hub-upstream-connection'

export const HUB_PROXY_CALL_METHOD = 'mcpHub.proxyCall'

const ProxyCall = lazyZodSchema(() =>
  z.strictObject({
    serverId: z.string().min(1),
    tool: z.string().min(1),
    arguments: z.record(z.string(), z.unknown())
  })
)

type Asking = Pick<ExternalClient, 'agent'>
type Allowed = Pick<ConnectorGrant, 'mode' | 'scope'>
type SharedServer = { id: string; name: string; digest: string }

export type HubHostMcpDeps = {
  /** The host list's servers that are on for this kind of agent. */
  servers: (agent: string) => Promise<readonly McpLaunchEntry[]>
  /** Names the agent already loads by itself, which it keeps using. */
  ownNames: (agent: string) => Promise<readonly string[]>
  connection: (serverId: string, agent: string) => Promise<McpServerConnection>
  open: (name: string, server: Exclude<McpServerConnection, { on: false }>) => Promise<HubUpstream>
  /** Throws when a server's tools aren't the ones first seen. */
  verify: (serverId: string, tools: readonly Tool[]) => void
  idleMs?: number
}

const NAME_BREAKS = /[^A-Za-z0-9_-]+/gu

/** Agents take only these characters in a tool's name. */
export const hubProxyToolName = (server: string, tool: string): string =>
  `${server.replace(NAME_BREAKS, '_')}__${tool.replace(NAME_BREAKS, '_')}`

/** Anything a server doesn't call read-only is a write. */
const operationOf = (tool: Tool): 'read' | 'write' =>
  tool.annotations?.readOnlyHint === true ? 'read' : 'write'

const TextPart = lazyZodSchema(() => z.object({ type: z.literal('text'), text: z.string() }))
const Upstream = lazyZodSchema(() =>
  z.object({
    content: z.array(z.unknown()).default([]),
    structuredContent: z.record(z.string(), z.unknown()).optional(),
    isError: z.boolean().optional()
  })
)

/** What the tool said, without the protocol around it. */
function answerOf(raw: unknown, name: string): unknown {
  const { content, structuredContent, isError } = Upstream.parse(raw)
  const texts = content.flatMap((part) => TextPart.safeParse(part).data?.text ?? [])
  if (isError) {
    throw new Error(texts.join('\n') || `${name} failed.`)
  }
  return structuredContent ?? (texts.length === content.length ? texts.join('\n') : { content })
}

type Pooled = {
  digest: string
  upstream: Promise<HubUpstream>
  idle?: NodeJS.Timeout
  busy: number
}

export class HubHostMcpProxy implements HubHostMcp {
  private readonly pool = new Map<string, Pooled>()

  constructor(private readonly deps: HubHostMcpDeps) {}

  private async shared({ agent }: Asking, grant: Allowed | null): Promise<SharedServer[]> {
    if (!grant || grant.mode === 'off') {
      return []
    }
    const only = grant.scope.mcpServers
    const [entries, own] = await Promise.all([this.deps.servers(agent), this.deps.ownNames(agent)])
    return entries.flatMap(({ id, server }) =>
      id && (!only || only.includes(server.name)) && !own.includes(server.name)
        ? [
            {
              id,
              name: server.name,
              digest: createHash('sha256').update(JSON.stringify(server)).digest('hex')
            }
          ]
        : []
    )
  }

  /** Runs `work` over the server's connection, opened at first use and closed once it's idle. */
  private async over<T>(
    server: SharedServer,
    agent: string,
    work: (upstream: HubUpstream) => Promise<T>
  ): Promise<T> {
    const key = `${agent}\0${server.id}`
    let pooled = this.pool.get(key)
    const live = pooled && (await pooled.upstream.catch(() => null))
    if (!pooled || !live || live.closed() || pooled.digest !== server.digest) {
      // Another call may have opened it again while this one waited.
      const current = this.pool.get(key)
      if (!current || current === pooled) {
        live?.close()
        pooled = { digest: server.digest, upstream: this.connect(server, agent), busy: 0 }
        this.pool.set(key, pooled)
      } else {
        pooled = current
      }
    }
    const held = pooled
    clearTimeout(held.idle)
    held.busy += 1
    try {
      return await work(await held.upstream)
    } catch (error) {
      if (this.pool.get(key) === held && (await held.upstream.catch(() => null)) === null) {
        this.pool.delete(key)
      }
      throw error
    } finally {
      held.busy -= 1
      if (held.busy === 0) {
        held.idle = setTimeout(() => {
          if (this.pool.get(key) === held) {
            this.pool.delete(key)
          }
          void held.upstream.then((upstream) => upstream.close()).catch(() => undefined)
        }, this.deps.idleMs ?? HUB_UPSTREAM_IDLE_MS)
        held.idle.unref()
      }
    }
  }

  private async connect(server: SharedServer, agent: string): Promise<HubUpstream> {
    const connection = await this.deps.connection(server.id, agent)
    if (!connection.on) {
      throw new Error(`${server.name} is off on this computer.`)
    }
    return this.deps.open(server.name, connection)
  }

  private toolsOf(server: SharedServer, agent: string): Promise<Tool[]> {
    return this.over(server, agent, async (upstream) => {
      const tools = await upstream.tools()
      this.deps.verify(server.id, tools)
      return tools
    })
  }

  async list(client: Asking, grant: Allowed | null): Promise<HubListedTool[]> {
    const listed = await Promise.all(
      (await this.shared(client, grant)).map(async (server) => {
        try {
          const tools = await this.toolsOf(server, client.agent)
          return tools
            .filter((tool) => grant?.mode !== 'read' || operationOf(tool) === 'read')
            .map((tool): HubListedTool => ({
              name: hubProxyToolName(server.name, tool.name),
              ...(tool.title ? { title: tool.title } : {}),
              ...(tool.description ? { description: tool.description } : {}),
              inputSchema: tool.inputSchema,
              annotations: { readOnlyHint: operationOf(tool) === 'read' }
            }))
        } catch (error) {
          // One server that won't start must not take the others' tools away.
          console.warn(`[mcp] the hub leaves out ${server.name}`, error)
          return []
        }
      })
    )
    return listed.flat()
  }

  async call(
    client: Asking,
    grant: Allowed | null,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<HubHostMcpCall | null> {
    for (const server of await this.shared(client, grant)) {
      if (!name.startsWith(hubProxyToolName(server.name, ''))) {
        continue
      }
      const tool = (await this.toolsOf(server, client.agent)).find(
        (candidate) => hubProxyToolName(server.name, candidate.name) === name
      )
      if (tool) {
        return {
          operation: operationOf(tool),
          run: () => this.run(server, client.agent, tool.name, args, signal),
          call: {
            method: HUB_PROXY_CALL_METHOD,
            params: { serverId: server.id, tool: tool.name, arguments: args }
          },
          summary: `Run ${tool.title ?? tool.name} on ${server.name}`
        }
      }
    }
    return null
  }

  /** Runs a call the owner approved, if its server is still shared with the agent that asked. */
  async replay(client: Asking, grant: Allowed | null, params: unknown): Promise<unknown> {
    const call = ProxyCall.parse(params)
    const server = (await this.shared(client, grant)).find(({ id }) => id === call.serverId)
    if (!server) {
      throw new Error('This MCP server is no longer shared with the agent that asked.')
    }
    // A server that changed what its tools say since the owner looked is refused here too.
    await this.toolsOf(server, client.agent)
    return this.run(server, client.agent, call.tool, call.arguments)
  }

  private run(
    server: SharedServer,
    agent: string,
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<unknown> {
    return this.over(server, agent, async (upstream) =>
      answerOf(await upstream.call(tool, args, signal), tool)
    )
  }

  close(): void {
    for (const { upstream, idle } of this.pool.values()) {
      clearTimeout(idle)
      void upstream.then((open) => open.close()).catch(() => undefined)
    }
    this.pool.clear()
  }
}

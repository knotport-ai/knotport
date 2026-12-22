// Connects the Knotport MCP hub to this host: its accounts, its open repositories and its own methods.
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import { linearHostAccounts } from '../context-adapters/linear-host-credentials'
import { defaultContextIndexDbPath } from '../context-adapters/context-index-db'
import { HubHttpFront } from '../mcp-hub/hub-http-front'
import { setHubHttpEndpoint } from '../mcp-hub/hub-http-endpoint'
import type { HubAccount, HubRepo } from '../mcp-hub/hub-tool-call'
import { liveHubYields } from '../mcp-hub/hub-collision-scan'
import type { AgentMcpConfigContext } from '../mcp-servers/agent-configs/agent-mcp-config-locations'
import { McpHubService } from '../mcp-hub/mcp-hub-service'
import { APPLE_PERFORM_METHOD } from '../../shared/mcp-hub/hub-apple-tools'
import { appleRoute } from '../apple-events/apple-route'
import { runHubApple } from '../mcp-hub/hub-apple'
import type { KnotportRuntimeService } from './knotport-runtime'
import { hubHostMcpOf } from './mcp-hub-host-mcp-runtime'
import { inProcessOwnerCall } from './rpc/in-process-owner-call'

/** Where this host's agents keep their own MCP servers. */
export const hubConfigContext = (): AgentMcpConfigContext => ({
  homeDir: homedir(),
  env: process.env,
  platform: process.platform
})

const AFTER_STARTUP_MS = 3_000

/** The accounts of a group signed in on this computer, the default first. */
export async function hubAccountsOf(group: HubToolGroup): Promise<readonly HubAccount[]> {
  if (group === 'linear') {
    return linearHostAccounts()
  }
  const accounts = await getContextAdapterRuntime().host[group]?.listAccounts()
  return (accounts ?? [])
    .filter((account) => account.status === 'connected')
    .map(({ accountId }) => ({ id: accountId, argument: accountId }))
}

/** The checkout of `owner/name` on this host. `issues`: the one whose issues live there. */
export async function hubRepoOf(
  runtime: KnotportRuntimeService,
  slug: string,
  issues: boolean
): Promise<HubRepo | null> {
  for (const repo of runtime.listRepos()) {
    const selector = `id:${repo.id}`
    const found = await (
      issues ? runtime.getRepoIssueSource(selector) : runtime.getRepoSlug(selector)
    ).catch(() => null)
    if (found && `${found.owner}/${found.repo}`.toLowerCase() === slug) {
      return { selector, ...(repo.ghAccount ? { account: repo.ghAccount.user } : {}) }
    }
  }
  return null
}

const portKey = (): string => {
  const profile = createHash('sha256').update(getAppEnvironment().getPath('userData')).digest('hex')
  return `hub_http_port:${profile.slice(0, 16)}`
}

const fronts = new WeakMap<KnotportRuntimeService, HubHttpFront>()

/** The hub's HTTP address on this host; nothing listens there until `start`. */
export function hubHttpFrontOf(runtime: KnotportRuntimeService): HubHttpFront {
  const known = fronts.get(runtime)
  if (known) {
    return known
  }
  const { indexDb } = getContextAdapterRuntime()
  const front = new HubHttpFront({
    endpointOf: (clientToken) =>
      indexDb.externalClients.authenticate(clientToken)
        ? {
            listTools: () => mcpHubOf(runtime).listTools(clientToken),
            callTool: (name, args, signal) =>
              mcpHubOf(runtime).callTool({ clientToken, name, arguments: args }, signal)
          }
        : null,
    version: getAppEnvironment().getVersion(),
    lastPort: () => Number(indexDb.grants.meta(portKey())) || null,
    listening: (port) => {
      indexDb.grants.setMeta(portKey(), String(port))
      setHubHttpEndpoint(front.url())
    }
  })
  fronts.set(runtime, front)
  return front
}

/** After startup: listens again when a client's entry names the address. A host nobody attached an
 *  agent to opens neither the grant table nor a port for it. Answers what stops it. */
export function serveHubHttpWhenUsed(runtime: KnotportRuntimeService): () => void {
  let stopped = false
  const timer = setTimeout(async () => {
    const used = await stat(defaultContextIndexDbPath()).catch(() => null)
    if (!used || stopped) {
      return
    }
    const clients = getContextAdapterRuntime().indexDb.externalClients.list()
    if (clients.some((client) => client.transport === 'http')) {
      void hubHttpFrontOf(runtime)
        .start()
        .catch((error: unknown) => {
          console.warn('[mcp] the hub could not listen for HTTP clients', error)
        })
    }
  }, AFTER_STARTUP_MS)
  timer.unref()
  return () => {
    stopped = true
    clearTimeout(timer)
    fronts.get(runtime)?.close()
    hubHostMcpOf(runtime).close()
  }
}

const services = new WeakMap<KnotportRuntimeService, McpHubService>()

export function mcpHubOf(runtime: KnotportRuntimeService): McpHubService {
  const known = services.get(runtime)
  if (known) {
    return known
  }
  const call = inProcessOwnerCall(runtime)
  const service = new McpHubService({
    store: getContextAdapterRuntime(),
    accountsOf: hubAccountsOf,
    repoOf: (slug, issues) => hubRepoOf(runtime, slug, issues),
    yieldsOf: (client, cwd) => liveHubYields(client, hubConfigContext(), cwd),
    hostMcp: hubHostMcpOf(runtime),
    run: ({ method, params }, client, signal) =>
      method === APPLE_PERFORM_METHOD
        ? runHubApple(appleRoute(runtime), getContextAdapterRuntime().indexDb, client, params)
        : call(method, params, { kind: 'mcp-hub', clientId: client.id }, signal)
  })
  services.set(runtime, service)
  return service
}

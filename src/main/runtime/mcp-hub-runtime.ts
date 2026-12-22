// Connects the Knotport MCP hub to this host: its accounts, its open repositories and its own methods.
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import { linearHostAccounts } from '../context-adapters/linear-host-credentials'
import type { HubAccount, HubRepo } from '../mcp-hub/hub-tool-call'
import { McpHubService } from '../mcp-hub/mcp-hub-service'
import type { KnotportRuntimeService } from './knotport-runtime'
import { inProcessOwnerCall } from './rpc/in-process-owner-call'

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
    yieldsOf: async (client) => client.yields,
    run: ({ method, params }, client, signal) =>
      call(method, params, { kind: 'mcp-hub', clientId: client.id }, signal)
  })
  services.set(runtime, service)
  return service
}

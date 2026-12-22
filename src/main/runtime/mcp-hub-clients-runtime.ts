// Connects attaching and managing agents to this host: its files, its CLI and its accounts.
import { APPLE_SOURCES } from '../../shared/bots/apple-events'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { hubGroupHasTools } from '../../shared/mcp-hub/hub-tool-catalog'
import { HUB_TOOL_GROUPS, type HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { thisAppKnotportCliLauncher } from '../cli/launchers/this-app-knotport-cli-launcher'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import { HubAttach } from '../mcp-hub/hub-attach'
import { HubClientsAdmin } from '../mcp-hub/hub-clients-admin'
import { liveHubYields } from '../mcp-hub/hub-collision-scan'
import { hubHttpMetadata } from '../mcp-hub/hub-http-endpoint'
import type { KnotportRuntimeService } from './knotport-runtime'
import { hubAccountsOf, hubConfigContext, hubHttpFrontOf } from './mcp-hub-runtime'

const NEEDS_NO_ACCOUNT: ReadonlySet<HubToolGroup> = new Set([
  'knotport_chat',
  'knotport_tasks',
  'knotport_collab',
  'host_mcp'
])

const APPLE: ReadonlySet<string> = new Set(APPLE_SOURCES)

async function availableGroups(): Promise<HubToolGroup[]> {
  const offered = await Promise.all(
    HUB_TOOL_GROUPS.filter(hubGroupHasTools).map(async (group) =>
      NEEDS_NO_ACCOUNT.has(group) || (!APPLE.has(group) && (await hubAccountsOf(group)).length > 0)
        ? [group]
        : []
    )
  )
  return offered.flat()
}

/** The Knotport the entries belong to, and the agents' files they go in. */
function hubHost() {
  const userDataPath = getAppEnvironment().getPath('userData')
  return {
    userDataPath,
    context: hubConfigContext(),
    launcher: thisAppKnotportCliLauncher(userDataPath)
  }
}

export function hubAttachOf(runtime: KnotportRuntimeService): HubAttach {
  return new HubAttach({
    store: getContextAdapterRuntime(),
    ...hubHost(),
    hubUrl: () => hubHttpFrontOf(runtime).start(),
    availableGroups
  })
}

export function hubClientsAdmin(): HubClientsAdmin {
  const { launcher, ...files } = hubHost()
  return new HubClientsAdmin({
    store: getContextAdapterRuntime(),
    files,
    launcherFound: launcher !== null,
    accountsOf: hubAccountsOf,
    yieldsOf: (client) => liveHubYields(client, hubConfigContext(), null),
    httpUrl: () => hubHttpMetadata().mcpHubEndpoint ?? null
  })
}

import type { BotConnectorPermissionMode } from '../../shared/context-adapters/types'
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import { hubGroupHasTools } from '../../shared/mcp-hub/hub-tool-catalog'
import { HUB_TOOL_GROUPS, hubToolGroupName } from '../../shared/mcp-hub/hub-tool-groups'
import type { ConnectorGrant } from '../context-adapters/connector-grant-row'
import type { ExternalClient } from './external-client-store'

const ACCESS: Readonly<Record<BotConnectorPermissionMode, string>> = {
  off: 'off',
  read: 'read only',
  ask_on_write: 'reads; the owner approves each write',
  auto_write: 'reads and writes'
}

/** What a client may do, in words for its model. */
export function hubWhoami(
  client: ExternalClient,
  grants: readonly ConnectorGrant[],
  yields: HubYields
) {
  const byGroup = new Map(grants.map((grant) => [String(grant.connectorId), grant]))
  return {
    connection: client.label,
    services: HUB_TOOL_GROUPS.filter(hubGroupHasTools).map((group) => {
      const grant = byGroup.get(group)
      const own = yields[group]
      return {
        service: hubToolGroupName(group),
        access:
          own && !own.managed
            ? `off here; use this agent's own "${own.to.name}"`
            : ACCESS[grant?.mode ?? 'off'],
        ...(group === 'github' && grant?.allowedRepos?.length
          ? { writableRepositories: grant.allowedRepos }
          : {}),
        ...(grant?.scope.accounts ? { accounts: grant.scope.accounts } : {})
      }
    }),
    askForMore: `The owner changes this in Knotport → Settings → Connections → ${client.label}.`
  }
}

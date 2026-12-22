// The rows an attached external agent starts with in the one grant table.
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import { EXTERNAL_CLIENT_DEFAULT_MODES } from '../../shared/mcp-hub/hub-defaults'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { externalClientPrincipalKey, type ConnectorGrantStore } from './connector-grant-store'

/** A client's starting row for one group: off while the agent uses its own way to the service. */
export function putClientDefault(
  store: ConnectorGrantStore,
  clientId: string,
  group: HubToolGroup,
  own: HubYields[HubToolGroup]
): void {
  const yielded = own && !own.managed ? own : undefined
  store.put(externalClientPrincipalKey(clientId), group, {
    mode: yielded ? 'off' : EXTERNAL_CLIENT_DEFAULT_MODES[group],
    origin: 'baseline',
    principalType: 'external_client',
    ...(yielded ? { scope: { yieldedTo: yielded.to.name } } : {})
  })
}

/** Gives a newly attached external agent its rows: asking before each write for what this host has,
 *  and off where the agent already has its own way to the service. */
export function seedExternalClientGrants(
  store: ConnectorGrantStore,
  clientId: string,
  groups: readonly HubToolGroup[],
  yields: HubYields = {}
): void {
  const principalKey = externalClientPrincipalKey(clientId)
  store.transact(() => {
    for (const group of groups) {
      putClientDefault(store, clientId, group, yields[group])
    }
    store.markSeeded(principalKey)
  })
}

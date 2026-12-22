// Who uses each account signed in on this computer, and how, read from the one grant table.
import { APPLE_SOURCES } from '../../shared/bots/apple-events'
import {
  connectorsOfAccount,
  SIGNED_OUT_ACCOUNT,
  type AccountUsage,
  type ConnectionPrincipal
} from '../../shared/connections/connection-views'
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import { hubGroupHasTools } from '../../shared/mcp-hub/hub-tool-catalog'
import { isHubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import {
  externalClientPrincipalKey,
  type ConnectorGrantStore
} from '../context-adapters/connector-grant-store'
import type { ConnectorGrant } from '../context-adapters/connector-grant-row'
import { sameAccount } from '../context-adapters/host-credential-resolver'
import type { ExternalClient } from '../mcp-hub/external-client-store'

/** Apple data has no account: the Mac itself is signed in. */
export const THIS_MAC = 'this-mac'

/** Services whose tools need an account signed in on this computer. */
const SIGN_IN_SERVICES = ['gmail', 'github', 'linear'] as const

export type AccountUsageFacts = {
  accounts: readonly { connectorId: string; accountId: string }[]
  bots: readonly { id: string; name: string }[]
  /** Writes a bot's first rows, as its first use would. */
  grantsOfBot: (botId: string) => ConnectorGrantStore
  clients: readonly { client: ExternalClient; yields: HubYields }[]
  grants: ConnectorGrantStore
}

function access(row: ConnectorGrant | undefined) {
  return {
    mode: row?.mode ?? ('off' as const),
    // Nothing starts with auto write now; a bot that still has it kept it from before.
    isDefault: row?.origin === 'baseline' && row.mode !== 'auto_write',
    ...(row?.allowedRepos ? { allowedRepos: row.allowedRepos } : {}),
    ...(row?.scope.allRepos ? { allRepos: true as const } : {}),
    ...(row?.scope.accounts ? { accounts: row.scope.accounts } : {})
  }
}

export function accountUsage(facts: AccountUsageFacts): AccountUsage[] {
  const rowsOf = (store: ConnectorGrantStore, key: string) =>
    new Map(store.list(key).map((row) => [String(row.connectorId), row]))
  const bots = facts.bots.map((bot) => ({ bot, rows: rowsOf(facts.grantsOfBot(bot.id), bot.id) }))
  const clients = facts.clients.map((entry) => ({
    ...entry,
    rows: rowsOf(facts.grants, externalClientPrincipalKey(entry.client.id))
  }))
  const principalsOf = (connectorId: string): ConnectionPrincipal[] => [
    ...bots.map(({ bot, rows }) => ({
      id: bot.id,
      type: 'bot' as const,
      label: bot.name,
      ...access(rows.get(connectorId))
    })),
    ...(isHubToolGroup(connectorId) && hubGroupHasTools(connectorId)
      ? clients.map(({ client, yields, rows }) => {
          const own = yields[connectorId]
          return {
            id: client.id,
            type: 'external_client' as const,
            label: client.label,
            agent: client.agent,
            ...access(rows.get(connectorId)),
            ...(own && !own.managed ? { yieldedTo: own.to.name } : {})
          }
        })
      : [])
  ]
  const apple = APPLE_SOURCES.flatMap((source) => {
    const principals = principalsOf(source).filter(({ mode }) => mode !== 'off')
    return principals.length > 0
      ? [{ connectorId: source, accountId: THIS_MAC, principals: principalsOf(source) }]
      : []
  })
  // Access outlives a sign-out, so the owner can still see who loses it until they sign in again.
  const signedOut = SIGN_IN_SERVICES.filter(
    (service) => !facts.accounts.some(({ connectorId }) => connectorId === service)
  ).map((connectorId) => ({ connectorId, accountId: SIGNED_OUT_ACCOUNT }))
  return [
    ...[...facts.accounts, ...signedOut].flatMap(({ connectorId, accountId }) =>
      connectorsOfAccount(connectorId).map((connector) => ({
        connectorId: connector,
        accountId,
        principals: principalsOf(connector).filter(
          ({ accounts }) =>
            accountId === SIGNED_OUT_ACCOUNT ||
            !accounts ||
            accounts.some((account) => sameAccount(account, accountId))
        )
      }))
    ),
    ...apple
  ]
}

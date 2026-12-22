// What one bot may do with each account the whole computer shares, read from the same answer that
// Settings › Connections shows.
import {
  connectorsOfAccount,
  type AccountUsage,
  type ConnectionPrincipal
} from '../../../../../shared/connections/connection-views'
import type { ContextConnectionSummary } from '../../../../../shared/context-adapters/types'
import type { UsageLine } from '../../settings/integrations/connections-usage-rows'

/** The bot's own line of the matrix for one service, whichever of its accounts are signed in. */
export function botAccessLine(
  usage: readonly AccountUsage[],
  bot: { id: string; name: string },
  connectorId: string
): UsageLine {
  const accessTo = (service: string): ConnectionPrincipal | null =>
    usage
      .filter((entry) => entry.connectorId === service)
      .flatMap(({ principals }) => principals)
      .find(({ type, id }) => type === 'bot' && id === bot.id) ?? null
  return {
    key: `bot:${bot.id}`,
    principal: { id: bot.id, type: 'bot', label: bot.name },
    cells: connectorsOfAccount(connectorId).map((service) => ({
      connectorId: service,
      access: accessTo(service)
    }))
  }
}

export type SharedService = {
  connectorId: string
  /** Empty while nobody is signed in here. */
  connections: readonly ContextConnectionSummary[]
}

/** One entry per service, however many of its accounts are signed in. */
export function sharedServices(
  rows: readonly { connectorId: string; connection: ContextConnectionSummary | null }[]
): SharedService[] {
  return [...Map.groupBy(rows, ({ connectorId }) => connectorId)].map(([connectorId, group]) => ({
    connectorId,
    connections: group.flatMap(({ connection }) => connection ?? [])
  }))
}

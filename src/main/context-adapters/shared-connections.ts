// What the owner connects on this computer serves every bot until they turn it off for one: the rows that
// say so, written once per bot and never over one the owner already has.
import { APPLE_GRANT_MODES } from '../../shared/bots/apple-events'
import { withEveryMcpServer } from '../../shared/bots/bot-mcp-servers'
import { isChiefOfStaffBot } from '../../shared/bots/chief-of-staff-policy'
import type { ConnectorGrantStore } from './connector-grant-store'
import {
  defaultMode,
  GOOGLE_GRANT_CONNECTORS,
  googleRows,
  grantDefaultsMigrated,
  HOST_MCP_CONNECTOR,
  hostMcpGrant,
  type GrantBot
} from './connector-grants'

/** Anyone but the owner can ask it something: a teammate it is shared with, or someone in its channels. */
const othersCanAsk = (bot: GrantBot): boolean =>
  (bot.members?.length ?? 0) > 0 || (bot.shares?.length ?? 0) > 0

/** The Mac data a bot gets once its owner connected it for any bot; the Mac's own prompt ran then. */
const SHARED_APPLE = ['apple-calendar', 'apple-reminders', 'apple-contacts'] as const
type SharedApple = (typeof SHARED_APPLE)[number]

export const isSharedAppleSource = (connectorId: string): connectorId is SharedApple =>
  SHARED_APPLE.some((source) => source === connectorId)

/** True while the owner has this Mac data on for any bot, so the Mac itself has been asked. */
export function appleConnected(store: ConnectorGrantStore, source: SharedApple): boolean {
  return store
    .listForConnector(source)
    .some((row) => row.principalType === 'bot' && row.mode !== 'off')
}

function shareApple(store: ConnectorGrantStore, bot: GrantBot, source: SharedApple): void {
  // Personal to this Mac's owner, so a bot others can ask gets it only by the owner's own choice.
  if (!store.has(bot.id, source) && !othersCanAsk(bot)) {
    store.put(bot.id, source, { mode: APPLE_GRANT_MODES[source], origin: 'baseline' })
  }
}

/** Connecting Mac data for one bot connects it for every bot whose owner hasn't said otherwise. */
export function shareAppleSource(
  store: ConnectorGrantStore,
  source: string,
  bots: readonly GrantBot[]
): void {
  if (isSharedAppleSource(source)) {
    store.transact(() => bots.forEach((bot) => shareApple(store, bot, source)))
  }
}

/**
 * Google's rows a bot lacks. One whose owner turned Google off, by either switch, stays off, and one that
 * others can ask waits for its owner, who confirms those people when turning Google on.
 */
function shareGoogle(store: ConnectorGrantStore, bot: GrantBot): void {
  const rows = googleRows(store, bot.id)
  const accounts = rows.find((row) => row.scope.accounts !== undefined)?.scope.accounts
  const off =
    bot.google === false ||
    othersCanAsk(bot) ||
    (rows.length > 0 && rows.every(({ mode }) => mode === 'off'))
  for (const connector of GOOGLE_GRANT_CONNECTORS) {
    if (!store.has(bot.id, connector)) {
      store.put(bot.id, connector, {
        mode: off ? 'off' : defaultMode(store, bot, connector),
        ...(accounts ? { scope: { accounts } } : {}),
        // A Superagent's Google waits for its owner, as the rest of its presets do.
        origin: isChiefOfStaffBot(bot) ? 'preset' : 'baseline'
      })
    }
  }
}

/**
 * What the owner connects on this computer serves every bot until they turn it off for one, so each bot
 * gets a row for it, once. A row already there stays, Off most of all. Returns whether it wrote anything.
 */
export function shareConnections(store: ConnectorGrantStore, bot: GrantBot): boolean {
  if (!grantDefaultsMigrated(store) || store.sharesConnections(bot.id)) {
    return false
  }
  return store.transact(() => {
    if (store.sharesConnections(bot.id)) {
      return false
    }
    shareGoogle(store, bot)
    if (!store.has(bot.id, 'timneh')) {
      store.put(bot.id, 'timneh', { mode: defaultMode(store, bot, 'timneh'), origin: 'baseline' })
    }
    if (!store.has(bot.id, HOST_MCP_CONNECTOR)) {
      // A server runs with the owner's sign-ins and nothing asks before its calls, so a bot that others
      // can ask, or that only reads, takes one only when its owner says so.
      const withheld = isChiefOfStaffBot(bot) || othersCanAsk(bot) || bot.hostMcpServers === false
      store.put(bot.id, HOST_MCP_CONNECTOR, {
        ...(hostMcpGrant(withEveryMcpServer(!withheld)) ?? { mode: 'off' }),
        origin: 'baseline'
      })
    }
    for (const source of SHARED_APPLE) {
      if (appleConnected(store, source)) {
        shareApple(store, bot, source)
      }
    }
    store.markSharesConnections(bot.id)
    return true
  })
}

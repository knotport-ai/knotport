import { getIntlLocale, translate } from '@/i18n/i18n'
import type { useTranslate } from '@/i18n/use-translate'
import type {
  ContextConnectionSummary,
  ContextConnectorId
} from '../../../../../shared/context-adapters/types'
import { connectorsOfAccount } from '../../../../../shared/connections/connection-views'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'

type RegisteredConnectorMeta = {
  id: ContextConnectorId
  displayName: string
  /** For a row whose name says more than its brand. */
  nameKey?: string
  anchorId: string
  subtitleKey: string
  subtitleFallback: string
}

const REGISTERED_CONNECTORS: readonly RegisteredConnectorMeta[] = [
  {
    id: 'gmail',
    displayName: 'Google',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.google,
    subtitleKey: 'settings.contextConnectors.hints.google',
    subtitleFallback: 'Gmail, Calendar, and Drive'
  },
  {
    id: 'github',
    displayName: 'GitHub',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.github,
    subtitleKey: 'settings.contextConnectors.hints.github',
    subtitleFallback: 'Pull requests, issues, and repository context'
  },
  {
    id: 'linear',
    displayName: 'Linear',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.linear,
    subtitleKey: 'settings.contextConnectors.hints.linear',
    subtitleFallback: 'Issues, projects, and workspace context'
  },
  {
    id: 'slack',
    displayName: 'Slack history (read-only token)',
    nameKey: 'settings.contextConnectors.slackHistoryName',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.slack,
    subtitleKey: 'settings.contextConnectors.hints.slack',
    subtitleFallback: "For search only. A bot's own Slack app is set up in its panel."
  },
  {
    id: 'timneh',
    displayName: 'Timneh',
    anchorId: INTEGRATION_SETTING_TARGET_IDS.timneh,
    subtitleKey: 'settings.contextConnectors.hints.timneh',
    subtitleFallback: 'Personal local memory node'
  }
]

export function formatSyncTimestamp(
  timestamp: number | undefined,
  t: ReturnType<typeof useTranslate>
): string {
  if (!timestamp) {
    return t('settings.contextConnectors.neverSynced', 'Not synced yet')
  }
  const diffMs = Math.max(0, Date.now() - timestamp)
  const diffMin = Math.floor(diffMs / 60_000)
  if (diffMin < 1) {
    return t('settings.contextConnectors.syncedJustNow', 'Synced just now')
  }
  if (diffMin < 60) {
    return t('settings.contextConnectors.syncedMinutesAgo', 'Synced {{count}}m ago', {
      count: diffMin
    })
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return t('settings.contextConnectors.syncedHoursAgo', 'Synced {{count}}h ago', {
      count: diffHours
    })
  }
  const formatted = new Date(timestamp).toLocaleDateString(getIntlLocale(), {
    month: 'short',
    day: 'numeric'
  })
  return t('settings.contextConnectors.syncedOnDate', 'Synced {{date}}', { date: formatted })
}

export function connectorDisplayName(connectorId: ContextConnectorId): string {
  const found = REGISTERED_CONNECTORS.find((entry) => entry.id === connectorId)
  if (!found) {
    return String(connectorId)
  }
  return found.nameKey ? translate(found.nameKey, found.displayName) : found.displayName
}

/** A connected row's name: the host's own, unless the row says more than its brand or one service. */
export function connectionDisplayName(connection: ContextConnectionSummary): string {
  const found = REGISTERED_CONNECTORS.find((entry) => entry.id === connection.connectorId)
  return found && (found.nameKey || found.id === 'gmail')
    ? connectorDisplayName(found.id)
    : connection.displayName
}

type ConnectorRowEntry =
  | {
      kind: 'connected'
      connection: ContextConnectionSummary
      /** How many accounts of its service are signed in. */
      accountCount: number
      anchorId?: string
      showDetails: boolean
    }
  | { kind: 'unconnected'; meta: RegisteredConnectorMeta; anchorId: string; showDetails: boolean }

export function buildConnectorRows(
  connections: readonly ContextConnectionSummary[]
): ConnectorRowEntry[] {
  // A Google sign-in is one row whatever it serves.
  const listed = connections.filter(
    ({ connectorId }) =>
      connectorId === 'gmail' || !connectorsOfAccount('gmail').includes(String(connectorId))
  )
  const known = REGISTERED_CONNECTORS.flatMap((meta): ConnectorRowEntry[] => {
    const matching = listed.filter((connection) => connection.connectorId === meta.id)
    return matching.length > 0
      ? matching.map((connection, index) => ({
          kind: 'connected',
          connection,
          accountCount: matching.length,
          anchorId: index === 0 ? meta.anchorId : undefined,
          showDetails: index === matching.length - 1
        }))
      : [{ kind: 'unconnected', meta, anchorId: meta.anchorId, showDetails: true }]
  })
  const others = listed
    .filter((connection) => !REGISTERED_CONNECTORS.some(({ id }) => id === connection.connectorId))
    .map((connection): ConnectorRowEntry => ({
      kind: 'connected',
      connection,
      accountCount: 1,
      showDetails: true
    }))
  return [...known, ...others]
}

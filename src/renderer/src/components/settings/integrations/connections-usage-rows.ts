// Turns "who may use each account" into the lines Settings › Connections shows under an account.
import type {
  AccountUsage,
  ConnectionPrincipal
} from '../../../../../shared/connections/connection-views'
import { connectorsOfAccount } from '../../../../../shared/connections/connection-views'
import type { Translate } from '@/i18n/use-translate'

export type UsagePrincipal = Pick<ConnectionPrincipal, 'id' | 'type' | 'label' | 'agent'>

/** A null access: the principal is limited to other accounts of this service. */
export type UsageCell = { connectorId: string; access: ConnectionPrincipal | null }

export type UsageLine = { key: string; principal: UsagePrincipal; cells: UsageCell[] }

export type UsageAccount = { connectorId: string; accountId: string }

/** One line per bot, then per attached agent, in the host's order; Google's three services share one. */
export function usageLines(usage: readonly AccountUsage[], account: UsageAccount): UsageLine[] {
  const connectors = connectorsOfAccount(account.connectorId)
  const byConnector = new Map(
    connectors.map((connectorId) => [
      connectorId,
      usage.find(
        (entry) => entry.connectorId === connectorId && entry.accountId === account.accountId
      )?.principals ?? []
    ])
  )
  const lines = new Map<string, UsagePrincipal>()
  for (const { id, type, label, agent } of [...byConnector.values()].flat()) {
    const key = `${type}:${id}`
    if (!lines.has(key)) {
      lines.set(key, { id, type, label, ...(agent ? { agent } : {}) })
    }
  }
  const all = [...lines].map(([key, principal]): UsageLine => ({
    key,
    principal,
    cells: connectors.map((connectorId) => ({
      connectorId,
      access:
        byConnector
          .get(connectorId)
          ?.find(({ id, type }) => id === principal.id && type === principal.type) ?? null
    }))
  }))
  return [
    ...all.filter(({ principal }) => principal.type === 'bot'),
    ...all.filter(({ principal }) => principal.type === 'external_client')
  ]
}

const reaches = ({ cells }: UsageLine): boolean =>
  cells.some(({ access }) => access !== null && access.mode !== 'off' && !access.yieldedTo)

/** The lines whose bot or agent can use the account now. */
export const activeUsageLines = (lines: readonly UsageLine[]): UsageLine[] => lines.filter(reaches)

/** "3 bots · 1 agent", or null when nothing uses the account. */
export function usageSummary(lines: readonly UsageLine[], t: Translate): string | null {
  const active = activeUsageLines(lines)
  const bots = active.filter(({ principal }) => principal.type === 'bot').length
  const agents = active.length - bots
  const parts = [
    ...(bots > 0
      ? [
          t('settings.connections.usage.bots', '{{count}} bots', {
            count: bots,
            defaultValue_one: '{{count}} bot'
          })
        ]
      : []),
    ...(agents > 0
      ? [
          t('settings.connections.usage.agents', '{{count}} agents', {
            count: agents,
            defaultValue_one: '{{count}} agent'
          })
        ]
      : [])
  ]
  return parts.length > 0 ? parts.join(' · ') : null
}

/** The one thing worth saying beside a line's access, the most limiting first. */
export function usageNote(
  line: UsageLine,
  accountCount: number,
  signedOut: boolean,
  t: Translate
): string | null {
  const shown = line.cells.flatMap(({ access }) => access ?? [])
  const yielded = shown.find(({ yieldedTo }) => yieldedTo)?.yieldedTo
  if (yielded) {
    return t('settings.connections.usage.yielding', 'Yielding to its own “{{name}}”', {
      name: yielded
    })
  }
  if (signedOut) {
    return t('settings.connections.usage.signedOut', 'Account signed out')
  }
  if (shown.some(({ allRepos, mode }) => allRepos && mode === 'auto_write')) {
    return t('settings.connections.usage.allReposBefore', 'All repositories (from before)')
  }
  const repos = shown.find(({ allowedRepos }) => allowedRepos?.length)?.allowedRepos?.length
  if (repos) {
    return t('settings.connections.usage.repositories', '{{count}} repositories', {
      count: repos,
      defaultValue_one: '{{count}} repository'
    })
  }
  const accounts = shown.find((access) => access.accounts)?.accounts?.length
  if (accounts && accountCount > 1) {
    return t('settings.connections.usage.accounts', '{{chosen}} of {{total}} accounts', {
      chosen: accounts,
      total: accountCount
    })
  }
  if (shown.length > 0 && shown.every(({ isDefault }) => isDefault)) {
    return t('settings.connections.usage.default', 'Default')
  }
  return null
}

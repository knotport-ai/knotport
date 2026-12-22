// The accounts this computer is signed in to, who uses each one, and taking one away.
import { useRef, useState } from 'react'
import { ChevronRight, LoaderCircle, RefreshCw, Unlink } from 'lucide-react'
import { AppleIcon } from '@/components/native-chat/apple-connector-presentation'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { isAppleSource } from '../../../../../shared/bots/apple-events'
import {
  SIGNED_OUT_ACCOUNT,
  type AccountUsage
} from '../../../../../shared/connections/connection-views'
import type {
  ContextConnectionSummary,
  ContextConnectorId
} from '../../../../../shared/context-adapters/types'
import { hubGroupHasTools } from '../../../../../shared/mcp-hub/hub-tool-catalog'
import { isHubToolGroup } from '../../../../../shared/mcp-hub/hub-tool-groups'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { AccountUsageMatrix, type AttachableAgent } from './AccountUsageMatrix'
import { ConnectionRow } from './ConnectionRow'
import { connectionServiceName } from './connection-names'
import { ConnectionStatusBadge, ConnectionUsageStatus } from './ConnectionStatusBadge'
import {
  usageLines,
  usageSummary,
  type UsageAccount,
  type UsageLine
} from './connections-usage-rows'
import {
  buildConnectorRows,
  connectionDisplayName,
  connectorDisplayName,
  formatSyncTimestamp
} from './context-connector-rows'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import { RevokeAccountDialog, type RevokeRequest } from './RevokeAccountDialog'
import type { AccountUsageState } from './use-account-usage'
import type { HostConnections } from './use-host-connections'

const NO_AGENTS: readonly AttachableAgent[] = []
const rowKeyOf = ({ connectorId, accountId }: UsageAccount): string => `${connectorId}:${accountId}`

export type HostSharedAccountsProps = {
  host: Omit<HostConnections, 'dialog'>
  usage: AccountUsageState
  attachable?: readonly AttachableAgent[]
  /** A service's other controls, such as the gh CLI's, inside its open row. */
  connectorDetails?: Partial<Record<ContextConnectorId, React.ReactNode>>
  /** What those controls add to the row's own line while it is closed. */
  connectorNotes?: Partial<Record<ContextConnectorId, React.ReactNode>>
  onAttach?: (agent: string) => void
  /** Rows open from the start, for a captured frame. */
  initiallyOpen?: readonly string[]
}

function SignInTag({ hostSignIn }: { hostSignIn: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="shrink-0 cursor-default text-xs text-muted-foreground">
          {hostSignIn
            ? t('settings.connections.tag.thisComputer', 'This computer')
            : t('settings.connections.tag.knotportOnly', 'Knotport only')}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        {hostSignIn
          ? t(
              'settings.connections.tag.thisComputerNote',
              'Signed in on this computer. Bots, agents and your terminal share this sign-in.'
            )
          : t(
              'settings.connections.tag.knotportOnlyNote',
              'Only Knotport holds this sign-in. Your terminal does not use it.'
            )}
      </TooltipContent>
    </Tooltip>
  )
}

export function HostSharedAccountsGroup({
  host,
  usage,
  attachable = NO_AGENTS,
  connectorDetails,
  connectorNotes,
  onAttach,
  initiallyOpen
}: HostSharedAccountsProps): React.JSX.Element {
  const t = useTranslate()
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => new Set(initiallyOpen))
  const [revoking, setRevoking] = useState<ContextConnectionSummary | null>(null)
  // Jump to the existing account controls without reordering the providers or remounting an editor.
  const targets = useRef(new Map<string, HTMLDivElement>())
  const { connections } = host
  const issues = connections.filter(({ status }) => status === 'needs_reauth' || status === 'error')
  const attachableFor = (connectorId: string): readonly AttachableAgent[] =>
    isHubToolGroup(connectorId) && hubGroupHasTools(connectorId) ? attachable : NO_AGENTS

  const setOpen = (key: string, open: boolean): void =>
    setOpenRows((current) =>
      open ? new Set([...current, key]) : new Set([...current].filter((entry) => entry !== key))
    )
  const opening = (key: string) => ({
    open: openRows.has(key),
    onOpenChange: (open: boolean) => setOpen(key, open)
  })
  const matrix = (
    account: UsageAccount,
    lines: readonly UsageLine[],
    accountCount: number
  ): React.JSX.Element => (
    <AccountUsageMatrix
      account={account}
      lines={lines}
      accountCount={accountCount}
      signedOut={account.accountId === SIGNED_OUT_ACCOUNT}
      attachable={
        account.accountId === SIGNED_OUT_ACCOUNT ? NO_AGENTS : attachableFor(account.connectorId)
      }
      usage={usage}
      onAttach={(agent) => onAttach?.(agent)}
    />
  )

  const revoke = async (
    connection: ContextConnectionSummary,
    request: RevokeRequest
  ): Promise<void> => {
    if (request.level !== 'principal') {
      await host.disconnect(connection, request.level)
      return
    }
    const { principal, cells } = request.line
    for (const { connectorId, access } of cells) {
      if (access && access.mode !== 'off') {
        await usage.assign({ principal, connectorId, mode: 'off' })
      }
    }
  }

  const unconnectedRow = (
    connectorId: ContextConnectorId,
    anchorId: string,
    subtitle: string
  ): React.JSX.Element => {
    const account = { connectorId: String(connectorId), accountId: SIGNED_OUT_ACCOUNT }
    const lines = usageLines(usage.usage, account)
    const connecting = host.connectingConnectorId === connectorId
    return (
      <ConnectionRow
        key={`unconnected:${String(connectorId)}`}
        id={anchorId}
        icon={<IntegrationIconBadge bare id={connectorId} />}
        name={connectorDisplayName(connectorId)}
        detail={
          <>
            {subtitle}
            {connectorNotes?.[connectorId]}
          </>
        }
        actions={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            // A button with an icon has 2px less padding; its label stays put.
            className={connecting ? 'mr-0.5' : undefined}
            disabled={connecting}
            onClick={() => host.connect(connectorId)}
          >
            {connecting ? <LoaderCircle className="size-3 animate-spin" /> : null}
            {connecting
              ? t('settings.contextConnectors.connecting', 'Connecting…')
              : t('settings.contextConnectors.connect', 'Connect')}
          </Button>
        }
        details={connectorDetails?.[connectorId]}
        {...opening(rowKeyOf(account))}
      >
        {matrix(account, lines, 1)}
      </ConnectionRow>
    )
  }

  const connectedRow = (
    connection: ContextConnectionSummary,
    accountCount: number,
    anchorId: string | undefined,
    showDetails: boolean
  ): React.JSX.Element => {
    const account = {
      connectorId: String(connection.connectorId),
      accountId: connection.accountId
    }
    const key = rowKeyOf(account)
    const lines = usageLines(usage.usage, account)
    const syncing = host.syncingKey === key || connection.status === 'syncing'
    return (
      <ConnectionRow
        key={key}
        id={anchorId}
        rowRef={(node) => {
          if (node) {
            targets.current.set(key, node)
          } else {
            targets.current.delete(key)
          }
        }}
        icon={<IntegrationIconBadge bare id={connection.connectorId} />}
        name={connectionDisplayName(connection)}
        tags={<SignInTag hostSignIn={connection.hostSignIn === true} />}
        detail={
          <>
            {[
              connection.accountLabel,
              ...(connection.indexedItemCount
                ? [
                    t('settings.contextConnectors.indexedCount', '{{count}} items indexed', {
                      count: connection.indexedItemCount
                    })
                  ]
                : []),
              formatSyncTimestamp(connection.lastSyncedAt, t)
            ].join(' · ')}
            {showDetails ? connectorNotes?.[connection.connectorId] : null}
          </>
        }
        problem={
          connection.lastError ??
          (connection.status === 'needs_reauth'
            ? t('settings.contextConnectors.status.needsReauth', 'Needs reconnect')
            : null)
        }
        status={
          <ConnectionUsageStatus
            status={syncing ? 'syncing' : connection.status}
            summary={usageSummary(lines, t)}
          />
        }
        actions={
          connection.status === 'needs_reauth' ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={syncing || host.connectingConnectorId === connection.connectorId}
              onClick={() => host.connect(connection.connectorId)}
            >
              {t('bots.google.reconnect', 'Reconnect')}
            </Button>
          ) : null
        }
        menuItems={
          <>
            <DropdownMenuItem
              disabled={syncing}
              onSelect={() => host.sync(connection.connectorId, connection.accountId)}
            >
              <RefreshCw />
              {t('settings.contextConnectors.syncNow', 'Sync now')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setRevoking(connection)}>
              <Unlink />
              {t('settings.connections.revoke.action', 'Revoke…')}
            </DropdownMenuItem>
          </>
        }
        details={showDetails ? connectorDetails?.[connection.connectorId] : undefined}
        {...opening(key)}
      >
        {matrix(account, lines, accountCount)}
      </ConnectionRow>
    )
  }

  const appleRow = ({ connectorId, accountId }: AccountUsage): React.JSX.Element | null => {
    if (!isAppleSource(connectorId)) {
      return null
    }
    const account = { connectorId, accountId }
    const lines = usageLines(usage.usage, account)
    return (
      <ConnectionRow
        key={connectorId}
        icon={<AppleIcon source={connectorId} className="size-5 shrink-0" />}
        name={connectionServiceName(connectorId, t)}
        detail={t('settings.connections.apple.thisMac', 'On this Mac')}
        status={<ConnectionUsageStatus status="connected" summary={usageSummary(lines, t)} />}
        {...opening(rowKeyOf(account))}
      >
        {matrix(account, lines, 1)}
      </ConnectionRow>
    )
  }

  return (
    <>
      {issues.length > 0 ? (
        <SettingsGroup title={t('bots.connectors.attention', 'Needs attention')}>
          {issues.map((connection) => {
            const key = rowKeyOf({
              connectorId: String(connection.connectorId),
              accountId: connection.accountId
            })
            return (
              <button
                key={key}
                type="button"
                data-settings-row=""
                className="flex w-full flex-wrap items-center gap-3 py-2.5 text-left text-sm font-medium hover:text-theme-accent focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => {
                  const target = targets.current.get(key)
                  target?.scrollIntoView({ block: 'center' })
                  target
                    ?.querySelector<HTMLButtonElement>('button:not([disabled])')
                    ?.focus({ preventScroll: true })
                }}
              >
                <IntegrationIconBadge bare id={connection.connectorId} />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  {connectionDisplayName(connection)} · {connection.accountLabel}
                </span>
                <ConnectionStatusBadge status={connection.status} />
                <ChevronRight className="size-4 text-badge-neutral" aria-hidden />
              </button>
            )
          })}
        </SettingsGroup>
      ) : null}
      <SettingsGroup
        id={INTEGRATION_SETTING_TARGET_IDS.contextConnectors}
        title={t('settings.connections.accounts.title', 'Host shared accounts')}
        description={t(
          'settings.connections.accounts.description',
          'Signed in once on this computer, and used by the bots and agents you allow.'
        )}
      >
        {buildConnectorRows(connections).map((entry) =>
          entry.kind === 'connected'
            ? connectedRow(entry.connection, entry.accountCount, entry.anchorId, entry.showDetails)
            : unconnectedRow(
                entry.meta.id,
                entry.anchorId,
                t(entry.meta.subtitleKey, entry.meta.subtitleFallback)
              )
        )}
        {usage.usage.map(appleRow)}
      </SettingsGroup>
      {revoking ? (
        <RevokeAccountDialog
          connection={revoking}
          name={connectionDisplayName(revoking)}
          lines={usageLines(usage.usage, {
            connectorId: String(revoking.connectorId),
            accountId: revoking.accountId
          })}
          onRevoke={(request) => revoke(revoking, request)}
          onClose={() => setRevoking(null)}
        />
      ) : null}
    </>
  )
}

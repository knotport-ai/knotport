import React, { useEffect, useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import { StatusBadge } from '@/components/ui/status-badge'
import { toast } from 'sonner'
import { callBotRpc } from '@/lib/bot-hosts'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  BotConnectorPermissionMode,
  BotConnectorPermissionRecord,
  ContextConnectionSummary,
  ContextConnectorId
} from '../../../../../shared/context-adapters/types'
import { botErrorMessage } from '../bot-presentation'
import gmailMark from '@/assets/google-products/gmail.svg'
import { BotContextPermissionMenu } from './BotContextPermissionMenu'
import { openBotConnectorPage } from '../bot-connector-page'
import { Button } from '@/components/ui/button'

export type BotContextAccessRowData = {
  connection: ContextConnectionSummary
  mode: BotConnectorPermissionMode
  /** Nobody has chosen this access; it is what a new bot starts with. */
  isDefault?: boolean
}

function StatusIndicator({
  status
}: {
  status: ContextConnectionSummary['status']
}): React.JSX.Element {
  const t = useTranslate()
  const statusLabel: Record<ContextConnectionSummary['status'], string> = {
    connected: t('bots.contextAccess.status.connected', 'Connected'),
    disconnected: t('bots.contextAccess.status.disconnected', 'Disconnected'),
    needs_reauth: t('bots.contextAccess.status.needsReauth', 'Needs reconnect'),
    syncing: t('bots.contextAccess.status.syncing', 'Syncing'),
    error: t('bots.contextAccess.status.error', 'Sync error')
  }
  const tone =
    status === 'connected'
      ? 'success'
      : status === 'needs_reauth' || status === 'error'
        ? 'error'
        : 'neutral'
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      {t('bots.contextAccess.accountStatus', 'Account status')}
      <StatusBadge tone={tone} busy={status === 'syncing'} wrap className="max-w-full">
        <span className="whitespace-normal">{statusLabel[status]}</span>
      </StatusBadge>
    </span>
  )
}

export function BotContextAccessCard({
  rows,
  onChangeMode,
  disabled = false,
  settingsPage = false,
  pendingConnectorIds,
  googleRowKey
}: {
  rows: readonly BotContextAccessRowData[]
  onChangeMode: (connectorId: ContextConnectorId, mode: BotConnectorPermissionMode) => void
  disabled?: boolean
  settingsPage?: boolean
  pendingConnectorIds?: ReadonlySet<ContextConnectorId>
  googleRowKey?: string
}): React.JSX.Element | null {
  const t = useTranslate()

  const accounts = Map.groupBy(rows, (row) => row.connection.connectorId)
  if (rows.length === 0) {
    return null
  }

  return (
    <section className={cn('@container/access mt-5', settingsPage ? undefined : 'mx-2')}>
      <h4 className="border-b border-settings-divider pb-2 text-sm font-semibold">
        {t('bots.contextAccess.heading', 'Context access')}
      </h4>
      <div>
        {Array.from(accounts.values()).map((group) => {
          const { connection, mode, isDefault } = group[0]!
          return (
            <div key={connection.connectorId} className="flex min-h-[52px] items-start gap-3 py-2">
              {connection.connectorId === 'gmail' ? (
                <img src={gmailMark} className="size-5 shrink-0 object-contain" alt="" />
              ) : (
                <IntegrationIconBadge bare id={connection.connectorId} />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium [overflow-wrap:anywhere]">
                  {connection.displayName}
                </div>
                {group.map(({ connection: account }) => (
                  <div key={account.accountId} className="mt-0.5 min-w-0">
                    <div className="text-xs text-badge-neutral [overflow-wrap:anywhere]">
                      {account.accountLabel}
                    </div>
                    <StatusIndicator status={account.status} />
                  </div>
                ))}
                {googleRowKey && connection.connectorId === 'gmail' ? (
                  <Button
                    variant="link"
                    size="inlineText"
                    disabled={disabled}
                    onClick={() => openBotConnectorPage(googleRowKey)}
                  >
                    {t('bots.connector.google.openConnection', 'Open Google connection')}
                  </Button>
                ) : null}
                {group.length > 1 ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t(
                      'bots.contextAccess.sharedMode',
                      'Bot access applies to all accounts listed here.'
                    )}
                  </p>
                ) : null}
              </div>
              <div className="grid max-w-[45%] shrink-0 justify-items-end gap-0.5 text-right text-xs text-muted-foreground">
                <span>{t('bots.contextAccess.botAccess', 'Bot access')}</span>
                <BotContextPermissionMenu
                  connectorName={connection.displayName}
                  value={mode}
                  disabled={disabled}
                  saving={pendingConnectorIds?.has(connection.connectorId) ?? false}
                  onChange={(nextMode) => onChangeMode(connection.connectorId, nextMode)}
                />
                {isDefault ? (
                  <span>{t('settings.connections.usage.default', 'Default')}</span>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
      <p className="mt-3 flex items-start gap-1.5 text-xs leading-4 text-badge-neutral">
        <LockKeyhole aria-hidden className="mt-px size-3.5 shrink-0" />
        {t('bots.contextAccess.ownerOnlyNote', 'Personal context is only available on your turns.')}
      </p>
    </section>
  )
}

export function BotContextAccessSection({
  bot,
  settingsPage = false,
  readOnly = false,
  googleRowKey
}: {
  bot: Bot
  settingsPage?: boolean
  readOnly?: boolean
  googleRowKey?: string
}): React.JSX.Element | null {
  const [connections, setConnections] = useState<ContextConnectionSummary[]>([])
  const [permissions, setPermissions] = useState<Record<string, BotConnectorPermissionMode>>({})
  const [defaults, setDefaults] = useState<ReadonlySet<string>>(() => new Set())
  const [pendingConnectorIds, setPendingConnectorIds] = useState<ReadonlySet<ContextConnectorId>>(
    () => new Set()
  )

  useEffect(() => {
    let active = true
    void Promise.all([
      callBotRpc<{ connections: ContextConnectionSummary[] }>(
        bot,
        'contextAdapters.listConnections',
        {}
      ),
      callBotRpc<{ permissions: BotConnectorPermissionRecord[] }>(
        bot,
        'contextAdapters.getBotPermissions',
        { botId: bot.id }
      )
    ])
      .then(([connectionsRes, permissionsRes]) => {
        if (!active) {
          return
        }
        setConnections(connectionsRes.connections ?? [])
        const map: Record<string, BotConnectorPermissionMode> = {}
        for (const entry of permissionsRes.permissions ?? []) {
          map[String(entry.connectorId)] = entry.mode
        }
        setPermissions(map)
        setDefaults(
          new Set(
            (permissionsRes.permissions ?? [])
              // A bot from before asking became the start kept auto write; that is no default.
              .filter(({ origin, mode }) => origin === 'baseline' && mode !== 'auto_write')
              .map(({ connectorId }) => String(connectorId))
          )
        )
      })
      .catch(() => {
        // Older host or unpaired runtime: keep section hidden.
      })
    return () => {
      active = false
    }
  }, [bot])

  if (connections.length === 0) {
    return null
  }

  const rows: BotContextAccessRowData[] = connections.map((connection) => ({
    connection,
    mode: permissions[String(connection.connectorId)] ?? 'off',
    isDefault: defaults.has(String(connection.connectorId))
  }))

  const handleChangeMode = (
    connectorId: ContextConnectorId,
    mode: BotConnectorPermissionMode
  ): void => {
    const previous = permissions[String(connectorId)] ?? 'off'
    setPermissions((current) => ({ ...current, [String(connectorId)]: mode }))
    setPendingConnectorIds((current) => new Set(current).add(connectorId))
    void callBotRpc<{ permission: BotConnectorPermissionRecord }>(
      bot,
      'contextAdapters.setBotPermission',
      { botId: bot.id, connectorId, mode }
    )
      .then(() =>
        setDefaults(
          (current) => new Set([...current].filter((entry) => entry !== String(connectorId)))
        )
      )
      .catch((error: unknown) => {
        setPermissions((current) => ({ ...current, [String(connectorId)]: previous }))
        toast.error(botErrorMessage(error))
      })
      .finally(() => {
        setPendingConnectorIds((current) => {
          const next = new Set(current)
          next.delete(connectorId)
          return next
        })
      })
  }

  return (
    <BotContextAccessCard
      googleRowKey={googleRowKey}
      settingsPage={settingsPage}
      rows={rows}
      disabled={readOnly}
      pendingConnectorIds={pendingConnectorIds}
      onChangeMode={handleChangeMode}
    />
  )
}

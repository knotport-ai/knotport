import React, { useEffect, useState } from 'react'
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
import { BotContextPermissionPills } from './BotContextPermissionPills'

export type BotContextAccessRowData = {
  connection: ContextConnectionSummary
  mode: BotConnectorPermissionMode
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
    <StatusBadge tone={tone} busy={status === 'syncing'}>
      {statusLabel[status]}
    </StatusBadge>
  )
}

export function BotContextAccessCard({
  rows,
  onChangeMode,
  disabled = false,
  settingsPage = false,
  pendingConnectorId = null
}: {
  rows: readonly BotContextAccessRowData[]
  onChangeMode: (connectorId: ContextConnectorId, mode: BotConnectorPermissionMode) => void
  disabled?: boolean
  settingsPage?: boolean
  pendingConnectorId?: ContextConnectorId | null
}): React.JSX.Element | null {
  const t = useTranslate()

  const accounts = Map.groupBy(rows, (row) => row.connection.connectorId)
  if (rows.length === 0) {
    return null
  }

  return (
    <section className={cn('flex flex-col gap-1', settingsPage ? 'mt-6' : 'pt-2')}>
      <div
        className={cn(
          'flex items-center justify-between gap-2',
          settingsPage ? 'pb-2' : 'pr-1 pb-0.5 pl-3.25'
        )}
      >
        <h3
          className={settingsPage ? 'text-settings-heading font-semibold' : 'text-sm font-semibold'}
        >
          {t('bots.contextAccess.heading', 'Context access')}
        </h3>
      </div>
      <div className="divide-y divide-settings-divider rounded-xl bg-surface-raised shadow-surface-raised">
        {Array.from(accounts.values()).map((group) => {
          const { connection, mode } = group[0]!
          return (
            <div key={connection.connectorId} className="flex flex-col gap-2 px-3 py-2.5">
              {group.map(({ connection: account }) => (
                <div key={account.accountId} className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <IntegrationIconBadge bare id={connection.connectorId} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-foreground">
                        {connection.displayName}
                      </div>
                      <div className="truncate text-xs text-badge-neutral">
                        {account.accountLabel}
                      </div>
                    </div>
                  </div>
                  <StatusIndicator status={account.status} />
                </div>
              ))}
              <BotContextPermissionPills
                connectorName={connection.displayName}
                value={mode}
                disabled={disabled || pendingConnectorId === connection.connectorId}
                onChange={(nextMode) => onChangeMode(connection.connectorId, nextMode)}
              />
            </div>
          )
        })}
      </div>
      <p className={cn('pt-0.5 text-xs leading-4 text-badge-neutral', !settingsPage && 'px-3')}>
        {t(
          'bots.contextAccess.ownerOnlyNote',
          'Personal context access applies only to your own turns. Non-owner group or sandbox callers are denied.'
        )}
      </p>
    </section>
  )
}

export function BotContextAccessSection({
  bot,
  settingsPage = false,
  readOnly = false
}: {
  bot: Bot
  settingsPage?: boolean
  readOnly?: boolean
}): React.JSX.Element | null {
  const [connections, setConnections] = useState<ContextConnectionSummary[]>([])
  const [permissions, setPermissions] = useState<Record<string, BotConnectorPermissionMode>>({})
  const [pendingConnectorId, setPendingConnectorId] = useState<ContextConnectorId | null>(null)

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
    mode: permissions[String(connection.connectorId)] ?? 'off'
  }))

  const handleChangeMode = (
    connectorId: ContextConnectorId,
    mode: BotConnectorPermissionMode
  ): void => {
    const previous = permissions[String(connectorId)] ?? 'off'
    setPermissions((current) => ({ ...current, [String(connectorId)]: mode }))
    setPendingConnectorId(connectorId)
    void callBotRpc<{ permission: BotConnectorPermissionRecord }>(
      bot,
      'contextAdapters.setBotPermission',
      { botId: bot.id, connectorId, mode }
    )
      .catch((error: unknown) => {
        setPermissions((current) => ({ ...current, [String(connectorId)]: previous }))
        toast.error(botErrorMessage(error))
      })
      .finally(() => {
        setPendingConnectorId((current) => (current === connectorId ? null : current))
      })
  }

  return (
    <BotContextAccessCard
      settingsPage={settingsPage}
      rows={rows}
      disabled={readOnly}
      pendingConnectorId={pendingConnectorId}
      onChangeMode={handleChangeMode}
    />
  )
}

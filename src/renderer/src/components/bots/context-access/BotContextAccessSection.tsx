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
    <StatusBadge tone={tone} busy={status === 'syncing'} title={statusLabel[status]}>
      <span
        className={
          status === 'connected'
            ? 'text-muted-foreground @max-[400px]/access:sr-only'
            : 'whitespace-normal'
        }
      >
        {statusLabel[status]}
      </span>
    </StatusBadge>
  )
}

export function BotContextAccessCard({
  rows,
  onChangeMode,
  disabled = false,
  settingsPage = false,
  pendingConnectorIds
}: {
  rows: readonly BotContextAccessRowData[]
  onChangeMode: (connectorId: ContextConnectorId, mode: BotConnectorPermissionMode) => void
  disabled?: boolean
  settingsPage?: boolean
  pendingConnectorIds?: ReadonlySet<ContextConnectorId>
}): React.JSX.Element | null {
  const t = useTranslate()

  const accounts = Map.groupBy(rows, (row) => row.connection.connectorId)
  if (rows.length === 0) {
    return null
  }

  return (
    <section className={cn('@container/access', settingsPage ? 'mt-8' : 'mx-2 mt-6')}>
      <h3 className="border-b border-settings-divider pb-2.5 text-sm font-semibold">
        {t('bots.contextAccess.heading', 'Context access')}
      </h3>
      <div className="divide-y divide-settings-divider">
        {Array.from(accounts.values()).map((group) => {
          const { connection, mode } = group[0]!
          return (
            <div
              key={connection.connectorId}
              className="flex min-h-[59px] items-center gap-4 py-2 @max-[400px]/access:gap-2"
            >
              {connection.connectorId === 'gmail' ? (
                <img src={gmailMark} className="size-5 shrink-0 object-contain" alt="" />
              ) : (
                <IntegrationIconBadge bare id={connection.connectorId} />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                {group.map(({ connection: account }) => (
                  <div key={account.accountId} className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{connection.displayName}</div>
                      <div
                        className="truncate text-xs text-badge-neutral"
                        title={account.accountLabel}
                      >
                        {account.accountLabel}
                      </div>
                    </div>
                    <StatusIndicator status={account.status} />
                  </div>
                ))}
              </div>
              <BotContextPermissionMenu
                connectorName={connection.displayName}
                value={mode}
                disabled={disabled}
                saving={pendingConnectorIds?.has(connection.connectorId) ?? false}
                onChange={(nextMode) => onChangeMode(connection.connectorId, nextMode)}
              />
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
  readOnly = false
}: {
  bot: Bot
  settingsPage?: boolean
  readOnly?: boolean
}): React.JSX.Element | null {
  const [connections, setConnections] = useState<ContextConnectionSummary[]>([])
  const [permissions, setPermissions] = useState<Record<string, BotConnectorPermissionMode>>({})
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
    setPendingConnectorIds((current) => new Set(current).add(connectorId))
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
        setPendingConnectorIds((current) => {
          const next = new Set(current)
          next.delete(connectorId)
          return next
        })
      })
  }

  return (
    <BotContextAccessCard
      settingsPage={settingsPage}
      rows={rows}
      disabled={readOnly}
      pendingConnectorIds={pendingConnectorIds}
      onChangeMode={handleChangeMode}
    />
  )
}

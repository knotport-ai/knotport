import React, { useEffect, useState } from 'react'
import { Brain, Calendar, Github, HardDrive, Mail, MessageSquare, Plug } from 'lucide-react'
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

function ConnectorIcon({ connectorId }: { connectorId: ContextConnectorId }): React.JSX.Element {
  const iconClass = 'size-4 shrink-0 text-muted-foreground'
  switch (connectorId) {
    case 'gmail':
      return <Mail className={iconClass} />
    case 'google_calendar':
      return <Calendar className={iconClass} />
    case 'google_drive':
      return <HardDrive className={iconClass} />
    case 'github':
      return <Github className={iconClass} />
    case 'slack':
      return <MessageSquare className={iconClass} />
    case 'timneh':
      return <Brain className={iconClass} />
    case 'linear':
      return <Plug className={iconClass} />
    default:
      return <Plug className={iconClass} />
  }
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
  const dotClass =
    status === 'connected'
      ? 'bg-workspace-status-review'
      : status === 'syncing'
        ? 'bg-annotation-highlight'
        : status === 'needs_reauth' || status === 'error'
          ? 'bg-destructive'
          : 'bg-muted-foreground/50'

  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
      <span className={cn('size-1.5 rounded-full', dotClass)} aria-hidden="true" />
      {statusLabel[status]}
    </span>
  )
}

export function BotContextAccessCard({
  rows,
  onChangeMode,
  disabled = false,
  pendingConnectorId = null
}: {
  rows: readonly BotContextAccessRowData[]
  onChangeMode: (connectorId: ContextConnectorId, mode: BotConnectorPermissionMode) => void
  disabled?: boolean
  pendingConnectorId?: ContextConnectorId | null
}): React.JSX.Element | null {
  const t = useTranslate()

  if (rows.length === 0) {
    return null
  }

  return (
    <section className="flex flex-col gap-1 pt-2">
      <div className="flex items-center justify-between gap-2 pr-1 pb-0.5 pl-3.25">
        <h3 className="text-sm font-semibold">
          {t('bots.contextAccess.heading', 'Context access')}
        </h3>
      </div>
      <div className="divide-y divide-border rounded-[10px] border border-border bg-card">
        {rows.map(({ connection, mode }) => (
          <div
            key={`${String(connection.connectorId)}:${connection.accountId}`}
            className="flex flex-col gap-2 px-3 py-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <ConnectorIcon connectorId={connection.connectorId} />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-foreground">
                    {connection.displayName}
                  </div>
                  <div className="truncate text-2xs text-muted-foreground">
                    {connection.accountLabel}
                  </div>
                </div>
              </div>
              <StatusIndicator status={connection.status} />
            </div>
            <BotContextPermissionPills
              connectorName={connection.displayName}
              value={mode}
              disabled={disabled || pendingConnectorId === connection.connectorId}
              onChange={(nextMode) => onChangeMode(connection.connectorId, nextMode)}
            />
          </div>
        ))}
      </div>
      <p className="px-3.25 pt-0.5 text-2xs leading-4 text-muted-foreground">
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
  readOnly = false
}: {
  bot: Bot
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
      rows={rows}
      disabled={readOnly}
      pendingConnectorId={pendingConnectorId}
      onChangeMode={handleChangeMode}
    />
  )
}

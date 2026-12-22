import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, RefreshCw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  ContextAccessReason,
  ContextAuditRecord,
  ContextConnectorId
} from '../../../../../shared/context-adapters/types'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import {
  LOCAL_SETTINGS_HOST_SCOPE,
  type SettingsHostScope
} from '../host-scope/settings-host-scope'
import { SettingsGroup, SettingsGroupScrollRows } from '../section-layout/SettingsGroup'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'

export type SecurityAuditVerdictFilter = 'all' | 'allow' | 'requires_approval' | 'deny'

export type SecurityAuditLogSectionProps = {
  hostScope?: SettingsHostScope
  limit?: number
  onExportJson?: (records: readonly ContextAuditRecord[]) => void
}

const DEFAULT_AUDIT_LIMIT = 200

const CONNECTOR_LABELS: Readonly<Record<string, string>> = {
  gmail: 'Gmail',
  google_calendar: 'Google Calendar',
  google_drive: 'Google Drive',
  github: 'GitHub',
  linear: 'Linear',
  slack: 'Slack',
  timneh: 'Timneh'
}

const REASON_LABELS: Readonly<Record<ContextAccessReason, string>> = {
  allowed: 'Permitted by connector policy',
  requires_write_approval: 'Held for owner approval',
  connector_off: 'Connector disabled for this bot',
  write_forbidden: 'Write access blocked by policy',
  non_owner_denied: 'Blocked for non-owner caller',
  repo_not_allowed: 'Repository outside allowlist',
  account_not_allowed: 'Account outside allowlist',
  approval_mismatch: 'Request changed after it was approved',
  client_revoked: 'External agent was removed'
}

const VERDICT_STYLE = {
  allow: ['Allowed', 'success'],
  requires_approval: ['Asked', 'warning'],
  deny: ['Denied', 'error']
} as const satisfies Record<string, readonly [string, StatusBadgeTone]>

export function formatAuditConnectorName(connectorId: ContextConnectorId): string {
  return CONNECTOR_LABELS[String(connectorId)] ?? String(connectorId)
}

export function formatAuditTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return 'Unknown time'
  }
  try {
    return new Date(timestamp).toLocaleString(getIntlLocale(), {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  } catch {
    return new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ')
  }
}

function formatAuditSummary(record: ContextAuditRecord): string {
  const connector = formatAuditConnectorName(record.connectorId)
  const op = record.operation === 'write' ? 'Write' : 'Read'
  return `${connector} · ${op} · ${record.purpose?.trim() || REASON_LABELS[record.reason]}`
}

export function triggerAuditLogJsonDownload(records: readonly ContextAuditRecord[]): void {
  const payload = JSON.stringify(
    { exportedAt: new Date().toISOString(), count: records.length, entries: records },
    null,
    2
  )
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `knotport-security-audit-log-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
  } finally {
    URL.revokeObjectURL(url)
  }
}

function AuditLogRow({ record }: { record: ContextAuditRecord }): React.JSX.Element {
  const t = useTranslate()
  const [label, tone] = VERDICT_STYLE[record.decision]
  const iso =
    Number.isFinite(record.timestamp) && record.timestamp > 0
      ? new Date(record.timestamp).toISOString()
      : undefined
  return (
    <div
      data-settings-row=""
      className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 py-2.5"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-[13px] font-medium text-foreground">
            {formatAuditSummary(record)}
          </span>
          <StatusBadge tone={tone}>{label}</StatusBadge>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{record.botId}</span>
          <span aria-hidden="true">·</span>
          <span>{formatAuditConnectorName(record.connectorId)}</span>
          <StatusBadge variant="tag">
            {record.callerIsOwner
              ? t('settings.privacy.auditLog.actor.owner', 'Owner')
              : t('settings.privacy.auditLog.actor.nonOwner', 'Non-owner')}
          </StatusBadge>
        </div>
      </div>
      <time
        dateTime={iso}
        title={iso}
        className="shrink-0 pt-0.5 text-2xs tabular-nums text-muted-foreground"
      >
        {formatAuditTimestamp(record.timestamp)}
      </time>
    </div>
  )
}

export function SecurityAuditLogSection({
  hostScope = LOCAL_SETTINGS_HOST_SCOPE,
  limit = DEFAULT_AUDIT_LIMIT,
  onExportJson
}: SecurityAuditLogSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [logs, setLogs] = useState<ContextAuditRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [verdictFilter, setVerdictFilter] = useState<SecurityAuditVerdictFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const fetchLogs = useCallback(
    async (isManualRefresh: boolean): Promise<void> => {
      if (!hostScope.available) {
        if (mountedRef.current) {
          setLoading(false)
          setRefreshing(false)
          setErrorMessage(
            t(
              'settings.privacy.auditLog.hostUnavailable',
              'Audit history is unavailable while this host is disconnected.'
            )
          )
        }
        return
      }
      if (isManualRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setErrorMessage(null)
      try {
        const result = await callRuntimeRpc<{ logs?: ContextAuditRecord[] }>(
          hostScope.target,
          'contextAdapters.listAuditLogs',
          { limit }
        )
        if (!mountedRef.current) {
          return
        }
        const entries = Array.isArray(result?.logs) ? result.logs : []
        setLogs([...entries].sort((a, b) => b.timestamp - a.timestamp))
      } catch {
        if (mountedRef.current) {
          setErrorMessage(
            t(
              'settings.privacy.auditLog.loadError',
              'Could not load security audit history right now. Verify the local host is running and try again.'
            )
          )
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [hostScope.available, hostScope.target, limit, t]
  )

  useEffect(() => {
    void fetchLogs(false)
  }, [fetchLogs])

  const filteredLogs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return logs.filter((entry) => {
      if (verdictFilter !== 'all' && entry.decision !== verdictFilter) {
        return false
      }
      if (!query) {
        return true
      }
      const actor = entry.callerIsOwner ? 'owner' : 'non-owner'
      const fields = [
        entry.botId,
        String(entry.connectorId),
        formatAuditConnectorName(entry.connectorId),
        entry.operation,
        entry.purpose ?? '',
        REASON_LABELS[entry.reason],
        actor
      ]
      return fields.join(' ').toLowerCase().includes(query)
    })
  }, [logs, searchQuery, verdictFilter])

  const handleExport = useCallback((): void => {
    try {
      if (onExportJson) {
        onExportJson(filteredLogs)
      } else {
        triggerAuditLogJsonDownload(filteredLogs)
      }
      toast.success(
        t('settings.privacy.auditLog.exportSuccess', 'Security audit log exported as JSON')
      )
    } catch {
      toast.error(
        t('settings.privacy.auditLog.exportFailed', 'Could not export security audit log')
      )
    }
  }, [filteredLogs, onExportJson, t])

  const verdictOptions = useMemo(
    () => [
      { value: 'all' as const, label: t('settings.privacy.auditLog.filter.all', 'All') },
      { value: 'allow' as const, label: t('settings.privacy.auditLog.filter.allowed', 'Allowed') },
      {
        value: 'requires_approval' as const,
        label: t('settings.privacy.auditLog.filter.asked', 'Asked')
      },
      { value: 'deny' as const, label: t('settings.privacy.auditLog.filter.denied', 'Denied') }
    ],
    [t]
  )

  const hasActiveFilters = verdictFilter !== 'all' || searchQuery.trim() !== ''
  const emptyTitle = hasActiveFilters
    ? t('settings.privacy.auditLog.noMatchingEvents', 'No audit events match your current filters.')
    : t('settings.privacy.auditLog.emptyTitle', 'No security audit events recorded yet.')
  const emptyHint = hasActiveFilters
    ? t(
        'settings.privacy.auditLog.noMatchingHint',
        'Try switching the verdict filter or clearing the search query.'
      )
    : t(
        'settings.privacy.auditLog.emptyDescription',
        'Connector requests and decisions appear here automatically.'
      )

  return (
    <SettingsGroup
      id="privacy-security-audit-log"
      wrapAction
      title={
        <span className="text-sm font-semibold">
          {t('settings.privacy.auditLog.title', 'Security audit log')}
        </span>
      }
      description={t(
        'settings.privacy.auditLog.description',
        'Review connector activity and blocked actions on this computer.'
      )}
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={loading || refreshing}
            onClick={() => void fetchLogs(true)}
          >
            <RefreshCw
              className={cn('size-3.5', refreshing && 'animate-spin')}
              aria-hidden="true"
            />
            {t('settings.privacy.auditLog.refresh', 'Refresh')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={loading || filteredLogs.length === 0}
            onClick={handleExport}
          >
            <Download className="size-3.5" aria-hidden="true" />
            {t('settings.privacy.auditLog.exportJson', 'Export JSON')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 py-2.5">
        <SettingsSegmentedControl
          size="sm"
          ariaLabel={t(
            'settings.privacy.auditLog.verdictFilterLabel',
            'Filter audit events by verdict'
          )}
          value={verdictFilter}
          onChange={setVerdictFilter}
          options={verdictOptions}
        />
        <div className="relative min-w-[min(200px,100%)] flex-1 sm:max-w-[260px]">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            aria-label={t('settings.privacy.auditLog.searchLabel', 'Filter by bot or connector')}
            placeholder={t(
              'settings.privacy.auditLog.searchPlaceholder',
              'Filter by bot or connector...'
            )}
            className="h-7 pl-8 text-xs"
          />
        </div>
      </div>

      {loading ? (
        <div
          role="status"
          className="border-t border-settings-divider py-6 text-center text-xs text-muted-foreground"
        >
          {t('settings.privacy.auditLog.loading', 'Loading security audit events...')}
        </div>
      ) : errorMessage ? (
        <div role="alert" className="border-t border-settings-divider py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>{errorMessage}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => void fetchLogs(true)}
            >
              {t('settings.privacy.auditLog.retry', 'Try again')}
            </Button>
          </div>
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="border-t border-settings-divider py-6 text-center">
          <p className="text-[13px] font-medium text-foreground">{emptyTitle}</p>
          <p className="mt-1 text-xs text-muted-foreground">{emptyHint}</p>
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3 h-7 px-2.5 text-xs"
              onClick={() => {
                setVerdictFilter('all')
                setSearchQuery('')
              }}
            >
              {t('settings.privacy.auditLog.clearFilters', 'Clear filters')}
            </Button>
          ) : null}
        </div>
      ) : (
        <SettingsGroupScrollRows
          rowCount={filteredLogs.length}
          label={t('settings.privacy.auditLog.listLabel', 'Security audit events')}
        >
          {filteredLogs.map((record) => (
            <AuditLogRow key={record.id} record={record} />
          ))}
        </SettingsGroupScrollRows>
      )}
    </SettingsGroup>
  )
}

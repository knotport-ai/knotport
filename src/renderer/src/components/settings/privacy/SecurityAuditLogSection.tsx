import React, { useCallback, useMemo, useState } from 'react'
import { Download, RefreshCw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { ContextAuditRecord } from '../../../../../shared/context-adapters/types'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { NoticeSlot } from '../../ui/notice-slot'
import { SkeletonText } from '../../ui/skeleton'
import { SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import {
  LOCAL_SETTINGS_HOST_SCOPE,
  type SettingsHostScope
} from '../host-scope/settings-host-scope'
import { SettingsGroup, SettingsGroupScrollRows } from '../section-layout/SettingsGroup'
import { useRememberedRowCount } from '../section-layout/use-remembered-row-count'
import {
  AuditLogRow,
  AuditLogSkeletonRow,
  formatAuditConnectorName,
  REASON_LABELS
} from './SecurityAuditLogRows'

export type SecurityAuditVerdictFilter = 'all' | 'allow' | 'requires_approval' | 'deny'

export type SecurityAuditLogSectionProps = {
  hostScope?: SettingsHostScope
  limit?: number
  onExportJson?: (records: readonly ContextAuditRecord[]) => void
}

const DEFAULT_AUDIT_LIMIT = 200
const DEFAULT_SKELETON_ROWS = 3
const NO_LOGS: ContextAuditRecord[] = []

export const securityAuditLogs = createAsyncCache<ContextAuditRecord[]>()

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

export function SecurityAuditLogSection({
  hostScope = LOCAL_SETTINGS_HOST_SCOPE,
  limit = DEFAULT_AUDIT_LIMIT,
  onExportJson
}: SecurityAuditLogSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [verdictFilter, setVerdictFilter] = useState<SecurityAuditVerdictFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const {
    data: logs = NO_LOGS,
    loaded,
    loading,
    refreshing,
    error,
    refresh
  } = useCachedAsync(
    securityAuditLogs,
    { host: getRuntimeTargetHostId(hostScope.target), key: String(limit) },
    async () => {
      const result = await callRuntimeRpc<{ logs?: ContextAuditRecord[] }>(
        hostScope.target,
        'contextAdapters.listAuditLogs',
        { limit }
      )
      const entries = Array.isArray(result?.logs) ? result.logs : []
      return [...entries].sort((a, b) => b.timestamp - a.timestamp)
    },
    // A host that was removed keeps nothing on screen: its records may no longer be read or exported.
    { enabled: hostScope.available }
  )
  let errorMessage: string | null = null
  if (!hostScope.available) {
    errorMessage = t(
      'settings.privacy.auditLog.hostUnavailable',
      'Audit history is unavailable while this host is disconnected.'
    )
  } else if (error !== null) {
    errorMessage = t(
      'settings.privacy.auditLog.loadError',
      'Could not load security audit history right now. Verify the local host is running and try again.'
    )
  }
  const skeletonRows =
    useRememberedRowCount('security-audit-log', loaded, logs.length) ?? DEFAULT_SKELETON_ROWS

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
            disabled={loading || refreshing || !hostScope.available}
            onClick={() => void refresh()}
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
            disabled={!hostScope.available || loading || filteredLogs.length === 0}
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

      <NoticeSlot open={errorMessage !== null}>
        <div role="alert" className="border-t border-settings-divider py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>{errorMessage}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              busy={refreshing}
              disabled={!hostScope.available}
              onClick={() => void refresh()}
            >
              {t('settings.privacy.auditLog.retry', 'Try again')}
            </Button>
          </div>
        </div>
      </NoticeSlot>
      {loading ? (
        <>
          <span role="status" className="sr-only">
            {t('settings.privacy.auditLog.loading', 'Loading security audit events...')}
          </span>
          {skeletonRows === 0 ? (
            <div className="border-t border-settings-divider py-3.5">
              <p className="text-sm">
                <SkeletonText>{emptyTitle}</SkeletonText>
              </p>
              <p className="mt-0.5 text-xs">
                <SkeletonText>{emptyHint}</SkeletonText>
              </p>
            </div>
          ) : (
            <SettingsGroupScrollRows
              rowCount={skeletonRows}
              label={t('settings.privacy.auditLog.listLabel', 'Security audit events')}
            >
              {Array.from({ length: skeletonRows }, (_, index) => (
                <AuditLogSkeletonRow key={index} index={index} />
              ))}
            </SettingsGroupScrollRows>
          )}
        </>
      ) : !loaded ? null : filteredLogs.length === 0 ? (
        <div className="border-t border-settings-divider py-3.5">
          <p className="text-sm text-foreground">{emptyTitle}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{emptyHint}</p>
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

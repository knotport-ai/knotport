import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'
import type {
  ContextAccessReason,
  ContextAuditRecord,
  ContextConnectorId
} from '../../../../../shared/context-adapters/types'
import { SkeletonLine } from '../../ui/skeleton'

const CONNECTOR_LABELS: Readonly<Record<string, string>> = {
  gmail: 'Gmail',
  google_calendar: 'Google Calendar',
  google_drive: 'Google Drive',
  github: 'GitHub',
  linear: 'Linear',
  slack: 'Slack',
  timneh: 'Timneh'
}

export const REASON_LABELS: Readonly<Record<ContextAccessReason, string>> = {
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

function AuditRowFrame({
  heading,
  details,
  time
}: {
  heading: React.ReactNode
  details: React.ReactNode
  time: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-settings-row=""
      className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 py-2.5"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-[13px]">{heading}</div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {details}
        </div>
      </div>
      {time}
    </div>
  )
}

export function AuditLogRow({ record }: { record: ContextAuditRecord }): React.JSX.Element {
  const t = useTranslate()
  const [label, tone] = VERDICT_STYLE[record.decision]
  const iso =
    Number.isFinite(record.timestamp) && record.timestamp > 0
      ? new Date(record.timestamp).toISOString()
      : undefined
  return (
    <AuditRowFrame
      heading={
        <>
          <span className="truncate font-medium text-foreground">{formatAuditSummary(record)}</span>
          <StatusBadge tone={tone}>{label}</StatusBadge>
        </>
      }
      details={
        <>
          <span>{record.botId}</span>
          <span aria-hidden="true">·</span>
          <span>{formatAuditConnectorName(record.connectorId)}</span>
          <StatusBadge variant="tag">
            {record.callerIsOwner
              ? t('settings.privacy.auditLog.actor.owner', 'Owner')
              : t('settings.privacy.auditLog.actor.nonOwner', 'Non-owner')}
          </StatusBadge>
        </>
      }
      time={
        <time
          dateTime={iso}
          title={iso}
          className="shrink-0 pt-0.5 text-2xs tabular-nums text-muted-foreground"
        >
          {formatAuditTimestamp(record.timestamp)}
        </time>
      }
    />
  )
}

export function AuditLogSkeletonRow({ index }: { index: number }): React.JSX.Element {
  const t = useTranslate()
  return (
    <AuditRowFrame
      heading={<SkeletonLine width={[248, 208, 272][index % 3]} />}
      details={
        <>
          <SkeletonLine width={[128, 152, 112][index % 3]} />
          {/* The tag is the tallest thing on this line, so it holds the row's height. */}
          <StatusBadge variant="tag" aria-hidden className="invisible">
            {t('settings.privacy.auditLog.actor.owner', 'Owner')}
          </StatusBadge>
        </>
      }
      time={null}
    />
  )
}

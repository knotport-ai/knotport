// One grant as a borderless row: the pinned artifact (title, version, short digest), its risk tier
// and status, quota and expiry, and the actions its side may take. A grantee connects or revokes;
// the issuer pauses, resumes or revokes. Revoke asks once more before it acts, since it is final.
import { useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { cn } from '@/lib/class-names'
import { shortArtifactDigest } from '../../../../../shared/network/artifact-envelope'
import type { NetworkGrant } from '../../../../../shared/network/network-grant-wire'
import { formatCount, formatTimeLeft, grantStatusKey, type GrantWords } from './use-grant-words'

export type GrantRowAction = 'connect' | 'pause' | 'resume' | 'revoke'

function quotaLine(grant: NetworkGrant, words: GrantWords, issued: boolean): string | null {
  const { t } = words
  const daily = grant.quota_requests_per_day
  if (issued) {
    return daily !== null
      ? t('ucp.grants.usedToday', 'Used {{used}} of {{quota}} today · {{total}} in all', {
          used: formatCount(grant.used_daily_requests),
          quota: formatCount(daily),
          total: formatCount(grant.used_total_requests)
        })
      : t('ucp.grants.usedTotal', 'Used {{total}} in all', {
          total: formatCount(grant.used_total_requests)
        })
  }
  if (grant.access_mode === 'pull') {
    return null
  }
  const left = grant.remaining_daily_quota ?? daily
  return left !== null && daily !== null
    ? t('ucp.grants.leftToday', '{{left}} of {{quota}} left today', {
        left: formatCount(left),
        quota: formatCount(daily)
      })
    : null
}

export function GrantRow({
  grant,
  issued,
  words,
  nowMs,
  busy,
  connected,
  onAction
}: {
  grant: NetworkGrant
  /** The row of a grant this account issued, rather than received. */
  issued: boolean
  words: GrantWords
  nowMs: number
  busy: GrantRowAction | null
  connected?: boolean
  onAction: (action: GrantRowAction) => void
}): React.JSX.Element {
  const { t } = words
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const status = grantStatusKey(grant, nowMs)
  const version = grant.artifact_version
  const title = version?.title || version?.slug || grant.resource_id
  const expiresMs = grant.expires_at ? Date.parse(grant.expires_at) - nowMs : Number.NaN
  const counterparty = grant.counterparty?.display_name
  const facts = [
    words.access[grant.access_mode],
    status === 'revoked' || status === 'expired' ? null : quotaLine(grant, words, issued),
    status === 'active' && Number.isFinite(expiresMs)
      ? t('ucp.grants.expiresIn', 'Expires in {{span}}', {
          span: formatTimeLeft(expiresMs / 1000, t)
        })
      : null,
    counterparty
      ? issued
        ? t('ucp.grants.issuedTo', 'To {{name}}', { name: counterparty })
        : t('ucp.grants.issuedBy', 'From {{name}}', { name: counterparty })
      : null
  ].filter((part): part is string => Boolean(part))
  const spinner = (action: GrantRowAction) =>
    busy === action ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null
  const live = status === 'active'

  return (
    <div
      data-grant-id={grant.id}
      data-grant-status={status}
      className={cn('flex items-start gap-3 py-2.5 hover:bg-accent/40', RAIL_PAGE_GUTTER_X)}
    >
      <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-inner text-muted-foreground">
        <KeyRound className="size-3.5" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-1.5 tabular-nums">
          <span className="truncate text-[13px] font-medium text-foreground">{title}</span>
          {version?.version_label ? (
            <span className="shrink-0 font-mono text-2xs text-muted-foreground">
              @{version.version_label}
            </span>
          ) : null}
          <span className="shrink-0 font-mono text-2xs text-muted-foreground">
            {shortArtifactDigest(grant.manifest_digest)}
          </span>
        </div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
          {version?.risk_tier ? (
            <Badge variant="compactMuted" data-grant-risk={version.risk_tier}>
              {version.risk_tier}
            </Badge>
          ) : null}
          <Badge
            variant={status === 'revoked' ? 'compactDestructive' : 'compactSubtle'}
            data-grant-pill={status}
          >
            {words.status[status]}
          </Badge>
          <span className="min-w-0 truncate">{facts.join('  ·  ')}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 self-center">
        {!issued && live ? (
          <Button
            type="button"
            variant="secondary-pill"
            size="xs"
            disabled={busy !== null}
            data-grant-connect=""
            onClick={() => onAction('connect')}
          >
            {spinner('connect')}
            {connected
              ? t('ucp.grants.reconnect', 'Reconnect')
              : t('ucp.grants.connect', 'Connect')}
          </Button>
        ) : null}
        {issued && (status === 'active' || status === 'paused') ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy !== null}
            data-grant-toggle={status === 'active' ? 'pause' : 'resume'}
            onClick={() => onAction(status === 'active' ? 'pause' : 'resume')}
          >
            {spinner(status === 'active' ? 'pause' : 'resume')}
            {status === 'active'
              ? t('ucp.grants.pause', 'Pause')
              : t('ucp.grants.resume', 'Resume')}
          </Button>
        ) : null}
        {status === 'active' || status === 'paused' ? (
          <Button
            type="button"
            variant="ghost-muted-destructive"
            size="xs"
            disabled={busy !== null}
            data-grant-revoke={confirmRevoke ? 'confirm' : ''}
            onBlur={() => setConfirmRevoke(false)}
            onClick={() => {
              if (!confirmRevoke) {
                setConfirmRevoke(true)
                return
              }
              setConfirmRevoke(false)
              onAction('revoke')
            }}
          >
            {spinner('revoke')}
            {confirmRevoke
              ? t('ucp.grants.confirmRevoke', 'Revoke now')
              : t('ucp.grants.revoke', 'Revoke')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

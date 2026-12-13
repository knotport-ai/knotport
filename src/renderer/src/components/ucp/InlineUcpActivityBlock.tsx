// Compact inline UCP negotiation and owner-approval activity card for Bot and Group transcripts.
// Mirrors the visual grammar of `InlineDelegationBlock` (`NativeChatAgentMessageRow`) with
// resource address, buyer platform badge, line items, authoritative total, reservation TTL,
// status pill, and Approve / Decline controls wired to `ucp.checkouts.approve` / `.decline`.
import { useState } from 'react'
import { Check, Clock, Globe, Loader2, ShieldAlert, ShoppingBag, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { useNow } from '@/lib/window-activity/use-now'
import type { CheckoutLineItem, SettlementPolicy } from '../../../../shared/ucp/ucp-wire'
import { NativeChatAgentMessageRow } from '../native-chat/messages/rows/NativeChatAgentMessageRow'
import { formatKnotportNetworkError } from './ucp-error-message'
import { formatMinorCurrency, formatReservationCountdown } from './ucp-format'
import { ucpRpc } from './ucp-rpc'

export type UcpActivityStatus =
  | 'negotiating'
  | 'pending_approval'
  | 'approved'
  | 'declined'
  | 'expired'

export type UcpActivityView = {
  id: string
  resourceId: string
  resourceTitle: string
  resourceAddress: string
  checkoutId?: string | null
  negotiationId?: string | null
  orderId?: string | null
  buyerName: string
  buyerPlatformLabel?: string | null
  botName?: string | null
  status: UcpActivityStatus
  settlementPolicy?: SettlementPolicy
  currency: string
  totalMinor: number
  lineItems: readonly CheckoutLineItem[]
  expiresAt?: string | null
  createdAt?: string | null
  statusNote?: string | null
  declineReason?: string | null
}

export type InlineUcpActivityBlockProps = {
  activity: UcpActivityView
  canApprove?: boolean
  busy?: boolean
  nowMs?: number
  onApprove?: (args: { resourceId: string; checkoutId: string }) => void | Promise<void>
  onDecline?: (args: {
    resourceId: string
    checkoutId: string
    reason?: string
  }) => void | Promise<void>
  onOpenResource?: (uri: string) => void
  className?: string
}

function getStatusPillMeta(
  status: UcpActivityStatus,
  t: Translate
): { label: string; variant: 'compactMuted' | 'compactOutline' } {
  switch (status) {
    case 'negotiating':
      return { label: t('ucp.activity.status.negotiating', 'Negotiating'), variant: 'compactMuted' }
    case 'pending_approval':
      return {
        label: t('ucp.activity.status.pendingApproval', 'Pending approval'),
        variant: 'compactMuted'
      }
    case 'approved':
      return {
        label: t('ucp.activity.status.approved', 'Approved / Ordered'),
        variant: 'compactOutline'
      }
    case 'declined':
      return { label: t('ucp.activity.status.declined', 'Declined'), variant: 'compactOutline' }
    case 'expired':
      return { label: t('ucp.activity.status.expired', 'Expired'), variant: 'compactOutline' }
  }
}

function buildLineItemsSummary(
  lineItems: readonly CheckoutLineItem[],
  totalMinor: number,
  currency: string,
  t: Translate
): string {
  const formattedTotal = formatMinorCurrency(totalMinor, currency)
  if (lineItems.length === 0) {
    return formattedTotal
  }
  const first = lineItems[0]!
  const firstLabel = `${first.quantity} × ${first.title ?? first.sku ?? first.variant_id}`
  if (lineItems.length === 1) {
    return `${firstLabel} · ${formattedTotal}`
  }
  return t('ucp.activity.itemsSummaryMore', '{{first}} +{{more}} more · {{total}}', {
    first: firstLabel,
    more: lineItems.length - 1,
    total: formattedTotal
  })
}

export function InlineUcpActivityBlock({
  activity,
  canApprove = false,
  busy = false,
  nowMs,
  onApprove,
  onDecline,
  onOpenResource,
  className
}: InlineUcpActivityBlockProps): React.JSX.Element {
  const t = useTranslate()
  const [localPending, setLocalPending] = useState<'approve' | 'decline' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const clockNow = useNow(60_000)
  const effectiveNow = nowMs ?? clockNow
  const timestamp = activity.createdAt ? Date.parse(activity.createdAt) : Number.NaN
  const statusPill = getStatusPillMeta(activity.status, t)
  const holdCountdown =
    activity.status === 'pending_approval' || activity.status === 'negotiating'
      ? formatReservationCountdown(activity.expiresAt, effectiveNow, t)
      : null
  const formattedTotal = formatMinorCurrency(activity.totalMinor, activity.currency)
  const preview = buildLineItemsSummary(
    activity.lineItems,
    activity.totalMinor,
    activity.currency,
    t
  )
  const isBusy = busy || localPending !== null
  const showApprovalActions =
    canApprove && activity.status === 'pending_approval' && Boolean(activity.checkoutId)

  const handleApprove = async (): Promise<void> => {
    const checkoutId = activity.checkoutId
    if (!checkoutId || isBusy) {
      return
    }
    setLocalPending('approve')
    setActionError(null)
    await runWithFinally(
      async () => {
        try {
          const payload = { resourceId: activity.resourceId, checkoutId }
          await (onApprove ? onApprove(payload) : ucpRpc.approveCheckout(payload))
        } catch (err) {
          setActionError(formatKnotportNetworkError(err, 'checkout', t))
        }
      },
      () => setLocalPending(null)
    )
  }

  const handleDecline = async (): Promise<void> => {
    const checkoutId = activity.checkoutId
    if (!checkoutId || isBusy) {
      return
    }
    setLocalPending('decline')
    setActionError(null)
    await runWithFinally(
      async () => {
        try {
          const payload = { resourceId: activity.resourceId, checkoutId }
          await (onDecline ? onDecline(payload) : ucpRpc.declineCheckout(payload))
        } catch (err) {
          setActionError(formatKnotportNetworkError(err, 'checkout', t))
        }
      },
      () => setLocalPending(null)
    )
  }

  return (
    <div
      data-inline-ucp-activity={activity.id}
      data-ucp-status={activity.status}
      className={cn('flex w-full flex-col gap-1.5 py-0.5', className)}
    >
      <NativeChatAgentMessageRow
        className="w-full"
        icon={<ShoppingBag className="size-3.5 text-chat-foreground-faint" aria-hidden />}
        kind={t('ucp.activity.kind', 'Network order')}
        lead={t('ucp.activity.lead', 'Order request from')}
        spokenNames={activity.buyerName}
        names={(spoken) => (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <span aria-hidden={!spoken || undefined} className="truncate">
              {activity.buyerName}
            </span>
            {activity.buyerPlatformLabel ? (
              <Badge variant="compactOutline" className="shrink-0">
                {activity.buyerPlatformLabel}
              </Badge>
            ) : null}
          </span>
        )}
        preview={preview}
        more
        timestamp={Number.isFinite(timestamp) ? timestamp : null}
        disclosureKey={`ucp-activity:${activity.id}`}
        details={
          <div className="flex flex-col gap-2 text-xs text-chat-foreground">
            <div className="flex flex-wrap items-center gap-2 text-chat-foreground-faint">
              <span className="inline-flex items-center gap-1 font-mono text-2xs">
                <Globe className="size-3" aria-hidden />
                {activity.resourceAddress}
              </span>
              {activity.checkoutId ? (
                <span className="font-mono text-2xs">{activity.checkoutId}</span>
              ) : null}
              {activity.orderId ? (
                <span className="font-mono text-2xs">{activity.orderId}</span>
              ) : null}
            </div>

            {activity.lineItems.length > 0 ? (
              <div className="divide-y divide-border/60 rounded-md border border-border/70 bg-muted/25">
                {activity.lineItems.map((line) => (
                  <div
                    key={line.variant_id}
                    className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs"
                  >
                    <span className="min-w-0 truncate">
                      {line.quantity} × {line.title ?? line.sku ?? line.variant_id}
                    </span>
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                      {formatMinorCurrency(line.line_total_minor, line.currency)}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs font-medium">
                  <span>{t('ucp.activity.authoritativeTotal', 'Total')}</span>
                  <span className="font-mono">{formattedTotal}</span>
                </div>
              </div>
            ) : null}
          </div>
        }
      />

      <div className="flex flex-col gap-1.5 pl-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <Badge variant={statusPill.variant} data-ucp-status-pill="">
            {statusPill.label}
          </Badge>

          {onOpenResource ? (
            <button
              type="button"
              onClick={() => onOpenResource(activity.resourceAddress)}
              className="truncate font-mono text-2xs text-chat-foreground-faint underline-offset-2 hover:text-foreground hover:underline"
            >
              {activity.resourceAddress}
            </button>
          ) : (
            <span className="truncate font-mono text-2xs text-chat-foreground-faint">
              {activity.resourceAddress}
            </span>
          )}

          {holdCountdown ? (
            <span
              data-ucp-hold-countdown=""
              className="inline-flex items-center gap-1 text-2xs text-chat-foreground-faint"
            >
              <Clock className="size-3" aria-hidden />
              {holdCountdown}
            </span>
          ) : null}
        </div>

        {activity.statusNote ? (
          <p className="text-xs leading-relaxed text-chat-foreground-faint">
            {activity.botName
              ? `${activity.botName} · ${activity.statusNote}`
              : activity.statusNote}
          </p>
        ) : null}

        {activity.status === 'declined' && activity.declineReason ? (
          <p className="text-xs text-chat-foreground-faint">
            {t('ucp.activity.declinedReason', 'Declined · {{reason}}', {
              reason: activity.declineReason
            })}
          </p>
        ) : null}

        {showApprovalActions ? (
          <div data-ucp-approval-actions="" className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Button type="button" size="xs" disabled={isBusy} onClick={() => void handleApprove()}>
              {localPending === 'approve' ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : (
                <Check className="size-3" aria-hidden />
              )}
              {t('ucp.activity.approve', 'Approve')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={isBusy}
              onClick={() => void handleDecline()}
            >
              {localPending === 'decline' ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : (
                <X className="size-3" aria-hidden />
              )}
              {t('ucp.activity.decline', 'Decline')}
            </Button>
          </div>
        ) : null}

        {actionError ? (
          <div role="alert" className="inline-flex items-center gap-1.5 text-xs text-destructive">
            <ShieldAlert className="size-3.5 shrink-0" aria-hidden />
            <span>{actionError}</span>
          </div>
        ) : null}
      </div>
    </div>
  )
}

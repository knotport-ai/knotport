// Compact right-panel delegation rows fused into `BotGroupItemsPanel` and `ConversationHomeBody`
// (`Needs you` / `Working` / `Waiting` / `Done`), rendering only non-deduplicated delegations
// (Bot-targeted delegations with a linked BotItem stay represented once by that BotItem).
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { RowAgeColumn } from '@/components/ui/row-age-column'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotItemStatus } from '../../../../shared/bots/bot-items'
import type { AccountId } from '../../../../shared/conversations/people'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { BotItemStatusIcon } from '../bots/items/BotItemStatusIcon'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import { delegationRowStatus } from '../people/delegations/discussion-status'
import type { DelegationPanelBucket, FusedDelegationsResult } from './delegation-panel-fusion'
import type { InlineDelegationActions } from './InlineDelegationBlock'

const BUCKET_ORDER: readonly DelegationPanelBucket[] = ['needs_you', 'working', 'waiting', 'done']

function bucketStatusIcon(
  bucket: DelegationPanelBucket,
  state: DelegationView['state']
): BotItemStatus {
  if (bucket === 'needs_you') {
    return 'needs_you'
  }
  if (bucket === 'working') {
    return 'working'
  }
  if (bucket === 'waiting') {
    return 'waiting'
  }
  return state === 'declined' || state === 'withdrawn' || state === 'failed' ? 'canceled' : 'done'
}

export function DelegationPanelRows({
  fused,
  viewerAccountId,
  resolvePersonName,
  resolveBotName,
  busyId,
  actions,
  singleLine = false,
  now
}: {
  fused: FusedDelegationsResult
  viewerAccountId: AccountId
  resolvePersonName: (accountId: AccountId) => string
  resolveBotName: (botId: string) => string
  busyId: string | null
  actions: InlineDelegationActions
  /** Render crisp single-line rows matching Bot Home (no second subtitle line). */
  singleLine?: boolean
  now?: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const total =
    fused.buckets.needs_you.length +
    fused.buckets.working.length +
    fused.buckets.waiting.length +
    fused.buckets.done.length

  if (total === 0) {
    return null
  }

  const bucketTitle = (bucket: DelegationPanelBucket): string => {
    switch (bucket) {
      case 'needs_you':
        return singleLine
          ? t('bots.items.status.needsYou', 'Needs you')
          : t('conversations.delegation.panel.needsYou', 'Delegations needing you')
      case 'working':
        return singleLine
          ? t('bots.items.status.working', 'In progress')
          : t('conversations.delegation.panel.working', 'Working delegations')
      case 'waiting':
        return singleLine
          ? t('bots.items.status.waiting', 'Waiting')
          : t('conversations.delegation.panel.waiting', 'Waiting delegations')
      case 'done':
        return singleLine
          ? t('bots.items.status.closed', 'Closed')
          : t('conversations.delegation.panel.done', 'Settled delegations')
    }
  }

  return (
    <div
      data-delegation-panel-sections=""
      className={cn('flex flex-col', singleLine ? 'gap-2' : 'gap-3')}
    >
      {BUCKET_ORDER.map((bucket) => {
        const rows = fused.buckets[bucket]
        if (rows.length === 0) {
          return null
        }
        return (
          <section
            key={bucket}
            data-delegation-panel-bucket={bucket}
            className={cn('flex flex-col', singleLine ? 'gap-0.5' : 'gap-1')}
          >
            {singleLine ? (
              <BotPanelSectionHeader title={bucketTitle(bucket)} />
            ) : (
              <div className="flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">
                <span>{bucketTitle(bucket)}</span>
                <span className="tabular-nums">{rows.length}</span>
              </div>
            )}
            <div className={cn('flex flex-col', singleLine ? '' : 'gap-1')}>
              {rows.map((delegation) => (
                <DelegationPanelRow
                  key={delegation.id}
                  delegation={delegation}
                  bucket={bucket}
                  viewerAccountId={viewerAccountId}
                  fromName={
                    delegation.fromKind === 'bot' && delegation.fromBotId
                      ? resolveBotName(delegation.fromBotId)
                      : resolvePersonName(delegation.fromAccountId)
                  }
                  toName={
                    delegation.toKind === 'bot' && delegation.toBotId
                      ? resolveBotName(delegation.toBotId)
                      : resolvePersonName(delegation.toAccountId)
                  }
                  discussionStatus={delegationRowStatus(
                    delegation,
                    viewerAccountId,
                    { bot: resolveBotName, person: resolvePersonName },
                    t
                  )}
                  busy={busyId === delegation.id}
                  actions={actions}
                  singleLine={singleLine}
                  now={now}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function DelegationPanelRow({
  delegation,
  bucket,
  viewerAccountId,
  fromName,
  toName,
  discussionStatus,
  busy,
  actions,
  singleLine,
  now
}: {
  delegation: DelegationView
  bucket: DelegationPanelBucket
  viewerAccountId: AccountId
  fromName: string
  toName: string
  /** A bot-to-bot discussion's own status line, or null for any other delegation. */
  discussionStatus: string | null
  busy: boolean
  actions: InlineDelegationActions
  singleLine: boolean
  now?: number
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const isTargetPerson =
    delegation.toKind === 'person' && delegation.toAccountId === viewerAccountId
  const subject = formatPlainTextPreview(delegation.subject) || delegation.subject
  const subtitle =
    discussionStatus !== null
      ? discussionStatus
      : delegation.state === 'asked_back' && delegation.questionText
        ? formatPlainTextPreview(delegation.questionText) || delegation.questionText
        : delegation.state === 'done' && delegation.resultText
          ? formatPlainTextPreview(delegation.resultText) || delegation.resultText
          : delegation.fromAccountId === viewerAccountId
            ? t('conversations.delegation.panel.toTarget', 'To {{name}}', { name: toName })
            : t('conversations.delegation.panel.fromSender', 'From {{name}}', { name: fromName })

  if (singleLine) {
    const updatedMs = Date.parse(delegation.updatedAt)
    const canAct = isTargetPerson && delegation.state === 'requested'
    const closed = bucket === 'done'
    const tooltip = subtitle ? `${subject} · ${subtitle}` : subject
    return (
      <div
        data-delegation-panel-row={delegation.id}
        data-single-line-row=""
        title={tooltip}
        className="group/delegation flex min-w-0 items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent has-[:focus-visible]:bg-accent"
      >
        <span className="flex h-5 w-4 shrink-0 items-center justify-center">
          <BotItemStatusIcon status={bucketStatusIcon(bucket, delegation.state)} />
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[13px] leading-5',
            closed ? 'text-muted-foreground' : 'text-foreground'
          )}
        >
          {subject}
        </span>
        {canAct ? (
          <span className="flex shrink-0 items-center gap-0.5">
            {actions.onAccept ? (
              <Button
                type="button"
                variant="ghost-on-accent"
                size="icon-xs"
                aria-label={t('conversations.delegation.accept', 'Accept')}
                disabled={busy}
                onClick={() => void actions.onAccept?.(delegation)}
              >
                <Check className="size-3.5" aria-hidden />
              </Button>
            ) : null}
            {actions.onDecline ? (
              <Button
                type="button"
                variant="ghost-on-accent"
                size="icon-xs"
                aria-label={t('conversations.delegation.decline', 'Decline')}
                disabled={busy}
                onClick={() => void actions.onDecline?.(delegation)}
              >
                <X className="size-3.5" aria-hidden />
              </Button>
            ) : null}
          </span>
        ) : now !== undefined && Number.isFinite(updatedMs) ? (
          <RowAgeColumn className="@max-[284px]:hidden">
            {formatUiShortTimeAgo(updatedMs, intlLocale, now)}
          </RowAgeColumn>
        ) : null}
      </div>
    )
  }

  return (
    <div
      data-delegation-panel-row={delegation.id}
      className="flex flex-col gap-1 rounded-md border border-border/60 bg-background/70 px-2.5 py-2 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{subject}</span>
        <span className="shrink-0 text-2xs text-muted-foreground">
          {delegation.purpose === 'question'
            ? t('conversations.delegation.kind.question', 'Question')
            : t('conversations.delegation.kind.handoff', 'Handed off')}
        </span>
      </div>
      <p className="truncate text-muted-foreground">{subtitle}</p>
      {isTargetPerson && delegation.state === 'requested' ? (
        <div className="flex items-center gap-1 pt-0.5">
          {actions.onAccept ? (
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => void actions.onAccept?.(delegation)}
            >
              <Check className="size-3" aria-hidden />
              {t('conversations.delegation.accept', 'Accept')}
            </Button>
          ) : null}
          {actions.onDecline ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={busy}
              onClick={() => void actions.onDecline?.(delegation)}
            >
              <X className="size-3" aria-hidden />
              {t('conversations.delegation.decline', 'Decline')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

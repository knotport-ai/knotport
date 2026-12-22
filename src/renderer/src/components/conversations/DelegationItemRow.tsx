// One delegation or discussion in the panel, in the shape of a bot item's row: faces, status, number,
// title and age, and the whole row opens it.
import { useLayoutEffect, useRef } from 'react'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { RowAgeColumn } from '@/components/ui/row-age-column'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { BotItemNumberColumn } from '../bots/items/BotItemNumberColumn'
import { BotItemStatusGlyph } from '../bots/items/BotItemStatusGlyph'
import { delegationFrom, delegationTo } from './delegation-item-chain-step'
import { delegationItemStatus } from './delegation-panel-fusion'
import type { ParticipantOf } from './delegation-participants'
import { DelegationItemFaces } from './DelegationItemFaces'
import type { InlineDelegationActions } from './InlineDelegationBlock'

/** What the panel's rows need beyond the delegations themselves. */
export type DelegationItemList = {
  numbers: ReadonlyMap<string, number>
  participantOf: ParticipantOf
  onOpen: (delegation: DelegationView) => void
  /** The row to focus as the list shows: the one Back returns to. */
  focusId: string | null
  now: number
}

export function DelegationItemRow({
  delegation,
  viewerAccountId,
  subtitle,
  busy,
  actions,
  list
}: {
  delegation: DelegationView
  viewerAccountId: AccountId
  /** Where it stands, for the row's tooltip. */
  subtitle: string
  busy: boolean
  actions: InlineDelegationActions
  list: DelegationItemList
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const open = useRef<HTMLButtonElement | null>(null)
  const returned = list.focusId === delegation.id
  useLayoutEffect(() => {
    if (returned) {
      open.current?.focus()
    }
  }, [returned])
  const subject = formatPlainTextPreview(delegation.subject) || delegation.subject
  const status = delegationItemStatus(delegation, viewerAccountId)
  const closed = status === 'done' || status === 'canceled'
  const updatedAt = Date.parse(delegation.updatedAt)
  const canAct =
    delegation.state === 'requested' &&
    delegation.toKind === 'person' &&
    delegation.toAccountId === viewerAccountId
  const participants = [delegationFrom(delegation), delegationTo(delegation)].flatMap(
    (actor) => list.participantOf(actor) ?? []
  )
  return (
    <div
      data-delegation-panel-row={delegation.id}
      data-single-line-row=""
      className="group/delegation flex min-w-0 items-center gap-1 rounded-sm px-2 py-1 hover:bg-accent has-[:focus-visible]:bg-accent"
    >
      <DelegationItemFaces participants={participants} />
      <button
        ref={open}
        type="button"
        data-delegation-item-open=""
        title={subtitle ? `${subject} · ${subtitle}` : subject}
        className="flex min-w-0 flex-1 cursor-pointer items-center rounded-sm text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => list.onOpen(delegation)}
      >
        <span className="mr-0.5 flex h-5 w-4 shrink-0 items-center justify-center">
          <BotItemStatusGlyph status={status} />
        </span>
        <BotItemNumberColumn number={list.numbers.get(delegation.id) ?? 0} />
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[13px] leading-5',
            closed ? 'text-muted-foreground' : 'text-foreground'
          )}
        >
          {subject}
        </span>
        {!canAct && Number.isFinite(updatedAt) ? (
          <RowAgeColumn className="ml-2 @max-[284px]:hidden">
            {formatUiShortTimeAgo(updatedAt, intlLocale, list.now)}
          </RowAgeColumn>
        ) : null}
      </button>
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
      ) : null}
    </div>
  )
}

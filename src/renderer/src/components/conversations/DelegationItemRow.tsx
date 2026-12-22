// One delegation or discussion in the panel, in the shape of a bot item's row: faces, status, number,
// title and age, what it asks the viewer while it needs them, and the whole row opens it.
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
import { BotRowHoverCard } from '../bots/BotPanelRow'
import { BotItemNumberColumn } from '../bots/items/BotItemNumberColumn'
import { BotItemOwnerActionLine, BotItemQuestionCard } from '../bots/items/BotItemOwnerAction'
import { BotItemStatusGlyph } from '../bots/items/BotItemStatusGlyph'
import { BOT_ITEM_ROW_HOVER_ACTIONS } from '../bots/items/bot-item-row-hover-actions'
import { delegationRowQuestion } from './delegation-item-ask'
import { delegationFrom, delegationTo } from './delegation-item-chain-step'
import { delegationItemStatus } from './delegation-panel-fusion'
import type { ParticipantOf } from './delegation-participants'
import { DelegationItemFaces } from './DelegationItemFaces'
import type { InlineDelegationActions } from './InlineDelegationBlock'

/** What the panel's rows need beyond the delegations themselves. */
export type DelegationItemList = {
  numbers: ReadonlyMap<string, number>
  participantOf: ParticipantOf
  /** `section`: the rows it stands among, which the opened item steps through. */
  onOpen: (delegation: DelegationView, section: readonly DelegationView[]) => void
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
  list,
  section
}: {
  delegation: DelegationView
  viewerAccountId: AccountId
  /** Where it stands, for the row's tooltip. */
  subtitle: string
  busy: boolean
  actions: InlineDelegationActions
  list: DelegationItemList
  section: readonly DelegationView[]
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
  const question = delegationRowQuestion(delegation, viewerAccountId, t)
  return (
    <div
      data-delegation-panel-row={delegation.id}
      data-single-line-row={question ? undefined : ''}
      className="group/item relative flex min-w-0 items-start gap-1 rounded-sm px-2 py-1 hover:bg-accent has-[:focus-visible]:bg-accent has-[[data-state=open]]:bg-accent"
    >
      <DelegationItemFaces participants={participants} />
      <div className="relative min-w-0 flex-1">
        <BotRowHoverCard
          variant={question ? 'peek' : undefined}
          card={
            question ? (
              <BotItemQuestionCard
                title={subject}
                number={list.numbers.get(delegation.id)}
                question={question}
              />
            ) : null
          }
        >
          <button
            ref={open}
            type="button"
            data-delegation-item-open=""
            title={question ? undefined : subtitle ? `${subject} · ${subtitle}` : subject}
            className="block w-full min-w-0 cursor-pointer rounded-sm text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onClick={() => list.onOpen(delegation, section)}
          >
            <span className="flex min-w-0 items-start">
              <span className="mr-0.5 flex h-5 w-4 shrink-0 items-center justify-center">
                <BotItemStatusGlyph status={status} />
              </span>
              <BotItemNumberColumn number={list.numbers.get(delegation.id) ?? 0} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-[13px] leading-5',
                      closed ? 'text-muted-foreground' : 'text-foreground'
                    )}
                  >
                    {subject}
                  </span>
                  {Number.isFinite(updatedAt) ? (
                    <RowAgeColumn
                      className={
                        canAct
                          ? 'group-hover/item:invisible group-has-[:focus-visible]/item:invisible'
                          : undefined
                      }
                      ageClassName="@max-[284px]:hidden"
                    >
                      {formatUiShortTimeAgo(updatedAt, intlLocale, list.now)}
                    </RowAgeColumn>
                  ) : null}
                </span>
                {question ? <BotItemOwnerActionLine question={question} /> : null}
              </span>
            </span>
          </button>
        </BotRowHoverCard>
      </div>
      {canAct ? (
        <span className={cn(BOT_ITEM_ROW_HOVER_ACTIONS, 'gap-0.5')}>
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

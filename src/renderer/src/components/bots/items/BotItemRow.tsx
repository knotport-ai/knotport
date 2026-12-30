// Hover or keyboard focus swaps the age for Done, Snooze, and Cancel on open items; Needs you items show
// Dismiss in Cancel's place, whose menu keeps Canceled.
import { memo, useId } from 'react'
import { Check, Clock, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useMenuPointerExitClose } from '@/components/ui/menu-pointer-exit-close'
import { RowAgeColumn } from '@/components/ui/row-age-column'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FadeText } from '@/components/ui/fade-text'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { botItemActivityAt, type BotItem } from '../../../../../shared/bots/bot-items'
import { botItemRowGlyph } from '../../../../../shared/bots/bot-item-status-glyphs'
import { botItemWaitLine, botItemWaitOf } from '../../../../../shared/bots/bot-item-wait-reason'
import { botItemMovesOnItsOwn } from '../../../../../shared/bots/bot-item-wake'
import type { Bot } from '../../../../../shared/bot-types'
import { BotRowHoverCard } from '../BotPanelRow'
import { BotItemNumberColumn } from './BotItemNumberColumn'
import {
  BotItemOwnerActionLine,
  BotItemQuestionCard,
  BotItemDecisionPreview
} from './BotItemOwnerAction'
import { BotItemProgressPeek, BotItemTitleTip } from './BotItemHoverPreview'
import { BotItemRowFace } from './BotItemRowFace'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import {
  BOT_ITEM_ROW_ACTION_OVERLAY,
  BOT_ITEM_ROW_HOVER_ACTIONS
} from './bot-item-row-hover-actions'
import { BotItemOngoingGoalRowAction, canMakeOngoingGoal } from './BotItemOngoingGoal'
import { BotItemSnoozeMenuItems, type BotItemSnoozing } from './BotItemSnooze'
import { formatBotItemSnoozeTime } from './bot-item-snooze-time'
import { BotItemDiffChip } from './BotItemDiffChip'
import { useBotItemWorktreeChanges } from './use-bot-item-worktree-changes'
import { isRichBotItemPreview } from './bot-item-hover-tier'
import { botTakesDismiss } from './bot-item-bulk-writes'
import { sameBotItemForRow } from './bot-item-row-equality'
import { clickPoint } from '@/lib/card-exit-motion/use-card-exit-motion'

type BotItemRowProps = {
  item: BotItem
  compact?: boolean
  stale: boolean
  /** In the Snoozed group: its wake time goes in the age column. */
  snoozed?: boolean
  snoozing: BotItemSnoozing
  unseen: boolean
  selected: boolean
  /** Some row is checked: every row shows its checkbox. */
  selecting: boolean
  now: number
  onSelect: (item: BotItem, selected: boolean, range: boolean) => void
  onAction: (item: BotItem, action: BotItemRowAction) => void
  /** Its owning bot, used to resolve linked worker worktree changes. */
  bot?: Bot | null
  /** Its bot, in a group's merged list. */
  face?: Bot | null
  /** Its chat's name, when the list shows chats beyond the one it is about. */
  place?: string | null
  /** The teammates it is for, named before the age, when the list shows everyone's. */
  person?: string | null
  /** In the Tab order: a long group keeps one row there and moves between rows with arrows. */
  tabbable?: boolean
  /** Announced as a list item itself; false when its window's slot is the item. */
  listItem?: boolean
}

/** The item compares by value, as a fresh host read decodes it anew; every other prop by identity. */
function sameRowProps(prev: BotItemRowProps, next: BotItemRowProps): boolean {
  // The minute clock changes every row's age at once: that render needs no comparison.
  if (prev.now !== next.now) {
    return false
  }
  const before: Readonly<Record<string, unknown>> = prev
  const after: Readonly<Record<string, unknown>> = next
  const keys = Object.keys(after)
  return (
    keys.length === Object.keys(before).length &&
    keys.every((key) =>
      key === 'item' ? sameBotItemForRow(prev.item, next.item) : Object.is(before[key], after[key])
    )
  )
}

export type BotItemRowAction = {
  kind: 'open' | 'done' | 'cancel' | 'dismiss'
  /** The button pressed, so the row's exit can start from it. */
  from?: Element | null
  /** Where the pointer pressed it; null from the keyboard. */
  point?: { x: number; y: number } | null
}

function BotItemRowView({
  item,
  compact = false,
  stale,
  snoozed = false,
  snoozing,
  unseen,
  selected,
  selecting,
  now,
  onSelect,
  onAction,
  bot = null,
  face = null,
  place = null,
  person = null,
  tabbable = true,
  listItem = true
}: BotItemRowProps): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const t = useTranslate()
  const closed = item.status === 'done' || item.status === 'canceled'
  const doneLabel = t('bots.items.row.done', 'Done')
  const snoozeLabel = t('bots.items.snooze.menu', 'Snooze')
  const itemBot = bot ?? face
  const dismissable = item.status === 'needs_you' && itemBot !== null && botTakesDismiss(itemBot)
  const goalBot = itemBot && canMakeOngoingGoal(itemBot, item) ? itemBot : null
  const endLabel = dismissable
    ? t('bots.items.dismiss.action', 'Dismiss')
    : t('bots.items.row.cancel', 'Cancel')
  const viewChangedLabel = t('codeTools.viewChangedFiles', 'View changed files')
  const workerChanges = useBotItemWorktreeChanges(item, itemBot)
  const question = !stale && !snoozed && item.status === 'needs_you' ? item.question : null
  // In progress or closed: a peek when it links work, read from the list alone so the hover never
  // changes shape when the item's full read lands; otherwise its whole title, with nothing read.
  const progress = !stale && !snoozed && !question && (item.status === 'working' || closed)
  const peekBot = progress && isRichBotItemPreview(item) ? bot : null
  const waitReason = item.status === 'waiting' ? botItemWaitOf(item) : null
  const waitTime = (at: number) => formatBotItemSnoozeTime(at, now)
  const fullWait =
    waitReason && waitReason.group !== 'missing'
      ? botItemWaitLine(waitReason, t, waitTime, true)
      : null
  const wait =
    fullWait && !compact && waitReason ? botItemWaitLine(waitReason, t, waitTime) : fullWait
  // Waiting with nothing linked to wake its bot: only Knotport's check-back will.
  const noWake =
    item.status === 'waiting' && !botItemMovesOnItsOwn(item)
      ? t('bots.items.row.noWake', 'No wake source')
      : null
  const questionId = useId()
  const checkbox = selecting || selected
  const { rowRef, triggerRef, ...menu } = useMenuPointerExitClose<
    HTMLDivElement,
    HTMLButtonElement
  >()
  return (
    <div
      ref={rowRef}
      role={listItem ? 'listitem' : undefined}
      data-bot-item={item.number}
      data-exit-motion-item="card"
      className={cn(
        'group/item relative flex min-w-0 items-start rounded-sm px-2 py-1 hover:bg-accent has-[:focus-visible]:bg-accent has-[[aria-expanded=true]]:bg-accent has-[[data-state=open]]:bg-accent',
        'gap-1',
        selected && 'bg-accent'
      )}
    >
      {face ? <BotItemRowFace bot={face} /> : null}
      <div className="relative min-w-0 flex-1">
        <BotRowHoverCard
          variant={question || peekBot ? 'peek' : progress ? 'row-title' : undefined}
          card={
            question ? (
              bot ? (
                <BotItemDecisionPreview bot={bot} item={item} />
              ) : (
                <BotItemQuestionCard title={item.title} question={question} />
              )
            ) : peekBot ? (
              <BotItemProgressPeek bot={peekBot} item={item} now={now} />
            ) : progress ? (
              <BotItemTitleTip title={item.title} />
            ) : wait ? (
              <>
                <p className="font-medium text-foreground">{item.title}</p>
                <p className="mt-1 text-muted-foreground">{fullWait}</p>
              </>
            ) : null
          }
        >
          <button
            type="button"
            data-bot-item-open=""
            tabIndex={tabbable ? undefined : -1}
            aria-describedby={question || wait ? questionId : undefined}
            className="block w-full min-w-0 cursor-pointer rounded-sm text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onClick={() => onAction(item, { kind: 'open' })}
          >
            <span className="flex min-w-0 items-start">
              <span className="mr-0.5 flex h-5 w-4 shrink-0 items-center justify-center">
                <BotItemStatusGlyph status={botItemRowGlyph(item.status, snoozed, stale)} />
              </span>
              <BotItemNumberColumn number={item.number} />
              <span
                className={cn(
                  'min-w-0 flex-1',
                  compact && 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-2'
                )}
              >
                <span className={compact ? 'contents' : 'flex min-w-0 items-center gap-2'}>
                  <FadeText
                    // Every other row opens a card or a tip of its own.
                    withTooltip={!question && !progress && !wait}
                    tooltipContent={item.title}
                    tooltipAlign="start"
                    className={cn(
                      'flex-1 text-[13px] leading-5',
                      compact && 'font-medium',
                      closed ? 'text-muted-foreground' : 'text-foreground'
                    )}
                  >
                    {item.review && !snoozed ? (
                      <span className="mr-1.5 font-medium text-muted-foreground">
                        {t('bots.items.row.reviewPending', 'Needs review')}
                      </span>
                    ) : null}
                    {item.title}
                  </FadeText>
                  {/* Only rows with hover actions give the age up to them.
                      The person leads, so every dot sits on one axis against the age column. */}
                  <span
                    className={cn(
                      'flex shrink-0 items-center gap-2',
                      (!closed || goalBot) &&
                        'group-has-[:focus-visible]/item:invisible group-hover/item:invisible group-has-[[aria-expanded=true]]/item:invisible'
                    )}
                  >
                    {person ? (
                      <span className="max-w-28 truncate text-xs text-muted-foreground">
                        {person}
                      </span>
                    ) : null}
                    {snoozed && item.snoozedUntil !== null ? (
                      <RowAgeColumn unread={unseen}>
                        {t('bots.items.snooze.rowUntil', 'until {{when}}', {
                          when: formatBotItemSnoozeTime(item.snoozedUntil, now)
                        })}
                      </RowAgeColumn>
                    ) : (
                      <RowAgeColumn
                        unread={unseen}
                        compact={compact}
                        ageClassName={compact ? undefined : '@max-[284px]:hidden'}
                      >
                        {formatUiShortTimeAgo(botItemActivityAt(item, now), intlLocale, now)}
                      </RowAgeColumn>
                    )}
                  </span>
                </span>
                {/* Needs you items name the concrete verification check or decision question right on the row. */}
                {question ? <BotItemOwnerActionLine question={question} /> : null}
                {/* A group's list names the chat a row is from on a quiet second line. */}
                {wait || place || noWake ? (
                  <span className="flex min-w-0 gap-1.5 text-xs leading-4 text-muted-foreground">
                    {wait ? <span className="min-w-0 truncate">{wait}</span> : null}
                    {wait && noWake ? <span aria-hidden>·</span> : null}
                    {noWake ? (
                      <span className="shrink-0 text-muted-foreground/80">{noWake}</span>
                    ) : null}
                    {(wait || noWake) && place ? <span aria-hidden>·</span> : null}
                    {place ? (
                      <span className="min-w-0 truncate" title={place}>
                        {place}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </span>
            </span>
          </button>
        </BotRowHoverCard>
        {goalBot ? (
          <span
            data-exit-snapshot="skip"
            className={cn(BOT_ITEM_ROW_HOVER_ACTIONS, 'right-0 top-0')}
          >
            <BotItemOngoingGoalRowAction bot={goalBot} item={item} tabbable={tabbable} />
          </span>
        ) : null}
        {closed ? null : (
          // Keep actions in the tab order so focus can move from the title to an action.
          <span
            data-exit-snapshot="skip"
            className={cn(
              BOT_ITEM_ROW_ACTION_OVERLAY,
              'right-0 top-0 pointer-events-none flex gap-0.5 opacity-0 group-has-[:focus-visible]/item:pointer-events-auto group-has-[:focus-visible]/item:opacity-100 group-hover/item:pointer-events-auto group-hover/item:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100'
            )}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost-on-accent"
                  size="icon-xs"
                  aria-label={doneLabel}
                  tabIndex={tabbable ? undefined : -1}
                  onClick={(event) =>
                    onAction(item, {
                      kind: 'done',
                      from: event.currentTarget,
                      point: clickPoint(event)
                    })
                  }
                >
                  <Check className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {doneLabel}
              </TooltipContent>
            </Tooltip>
            <DropdownMenu open={menu.open} onOpenChange={menu.onOpenChange}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild ref={triggerRef} {...menu.triggerProps}>
                    <Button
                      variant="ghost-on-accent"
                      size="icon-xs"
                      aria-label={snoozeLabel}
                      tabIndex={tabbable ? undefined : -1}
                    >
                      <Clock className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4}>
                  {snoozeLabel}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" {...menu.contentProps}>
                <BotItemSnoozeMenuItems items={[item]} snoozing={snoozing} inSubmenu={false} />
              </DropdownMenuContent>
            </DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost-on-accent"
                  size="icon-xs"
                  aria-label={endLabel}
                  tabIndex={tabbable ? undefined : -1}
                  onClick={(event) =>
                    onAction(item, {
                      kind: dismissable ? 'dismiss' : 'cancel',
                      from: event.currentTarget,
                      point: clickPoint(event)
                    })
                  }
                >
                  <X className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {endLabel}
              </TooltipContent>
            </Tooltip>
          </span>
        )}
      </div>
      <Checkbox
        data-exit-snapshot="skip"
        tabIndex={tabbable ? undefined : -1}
        aria-label={t('bots.items.row.select', 'Select {{title}}', { title: item.title })}
        checked={selected}
        className={cn(
          'mt-0.5 size-3.5 shrink-0',
          !checkbox && 'hidden group-hover/item:flex group-has-[:focus-visible]/item:flex'
        )}
        onClick={(event) => {
          event.preventDefault()
          onSelect(item, !selected, event.shiftKey)
        }}
      />
      {workerChanges.hasDiff ? (
        <BotItemDiffChip
          label={viewChangedLabel}
          tabbable={tabbable}
          additions={workerChanges.additions}
          deletions={workerChanges.deletions}
          changedFileCount={workerChanges.changedFileCount}
          onOpenDiff={workerChanges.openItemDiff}
        />
      ) : null}
      {question || wait ? (
        <span id={questionId} hidden>
          {question ? question.text : fullWait}
        </span>
      ) : null}
    </div>
  )
}

/** Memoized: an update re-renders only the rows whose item or flags changed, so its handlers take the
 *  item and stay the same across the list's renders. The item compares by value, as every host read
 *  decodes every item anew; only the rows drawn pay the comparison. */
export const BotItemRow = memo(BotItemRowView, sameRowProps)

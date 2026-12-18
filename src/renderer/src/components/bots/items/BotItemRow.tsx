// Hover or keyboard focus swaps the age for Done, Snooze, and Cancel on open items.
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { botItemActivityAt, type BotItem } from '../../../../../shared/bots/bot-items'
import { botItemWaitLine, botItemWaitOf } from '../../../../../shared/bots/bot-item-wait-reason'
import type { Bot } from '../../../../../shared/bot-types'
import { structuralValuesEqual } from '../../../../../shared/collections/structural-value-equality'
import { BotRowHoverCard } from '../BotPanelRow'
import { BotItemNumberColumn } from './BotItemNumberColumn'
import {
  BotItemOwnerActionLine,
  BotItemQuestionCard,
  BotItemDecisionPreview
} from './BotItemOwnerAction'
import { BotItemRowFace } from './BotItemRowFace'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { BOT_ITEM_ROW_ACTION_OVERLAY } from './bot-item-row-hover-actions'
import { BotItemSnoozeMenuItems, type BotItemSnoozing } from './BotItemSnooze'
import { formatBotItemSnoozeTime } from './bot-item-snooze-time'
import { BotItemDiffChip } from './BotItemDiffChip'
import { useBotItemWorktreeChanges } from './use-bot-item-worktree-changes'

type BotItemRowProps = {
  item: BotItem
  compact?: boolean
  stale: boolean
  /** In the Snoozed group: grey like Stale, its wake time where the age goes. */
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

type ItemFieldEqual = (a: BotItem, b: BotItem) => boolean
const skipped: ItemFieldEqual = () => true

/** How each field compares when the version is unchanged. Only the item's own write bumps the version,
 *  so its long texts and links (which the row never shows) skip; its question by its event; joined
 *  parts (names, chat) compare by value. Typed per field, so a new field needs a rule. */
const ITEM_FIELD_RULES: Record<keyof BotItem, ItemFieldEqual> = {
  uid: (a, b) => a.uid === b.uid,
  number: (a, b) => a.number === b.number,
  owner: (a, b) => structuralValuesEqual(a.owner, b.owner),
  assignee: (a, b) => structuralValuesEqual(a.assignee, b.assignee),
  title: (a, b) => a.title === b.title,
  description: skipped,
  doneMeans: skipped,
  status: (a, b) => a.status === b.status,
  review: (a, b) => a.review?.revision === b.review?.revision,
  chat: (a, b) => structuralValuesEqual(a.chat, b.chat),
  madeBy: (a, b) => structuralValuesEqual(a.madeBy, b.madeBy),
  people: (a, b) => structuralValuesEqual(a.people, b.people),
  question: (a, b) => structuralValuesEqual(a.question, b.question),
  // Read by the item's own view; the row never shows it.
  waitingAsk: skipped,
  // Shown only in the item's header menu, which reads the live item.
  autoClose: skipped,
  selfClosing: skipped,
  closeNote: (a, b) => a.closeNote === b.closeNote,
  wait: (a, b) => a.wait?.text === b.wait?.text && a.wait?.at === b.wait?.at,
  links: (a, b) =>
    a.links.length === b.links.length &&
    a.links.every((left, index) => {
      const right = b.links[index]
      if (!right || left.kind !== right.kind || left.ref !== right.ref) {
        return false
      }
      if (left.kind === 'dispatch' && right.kind === 'dispatch') {
        return (
          left.latest === right.latest &&
          left.state === right.state &&
          (left.pr?.shown ? left.pr.worktreeId : null) ===
            (right.pr?.shown ? right.pr.worktreeId : null)
        )
      }
      if (left.kind === 'automation' && right.kind === 'automation') {
        return structuralValuesEqual(left, right)
      }
      return true
    }),
  version: (a, b) => a.version === b.version,
  lastEventId: (a, b) => a.lastEventId === b.lastEventId,
  othersLastEventId: (a, b) => a.othersLastEventId === b.othersLastEventId,
  snoozedUntil: (a, b) => a.snoozedUntil === b.snoozedUntil,
  lastActivityAt: (a, b) => a.lastActivityAt === b.lastActivityAt,
  createdAt: (a, b) => a.createdAt === b.createdAt,
  updatedAt: (a, b) => a.updatedAt === b.updatedAt,
  closedAt: (a, b) => a.closedAt === b.closedAt
}
const ITEM_FIELD_EQUALS = Object.values(ITEM_FIELD_RULES)

/** Equal for the row: a fresh host read decodes every item anew. Constant work per item. */
function sameItem(a: BotItem, b: BotItem): boolean {
  if (a === b) {
    return true
  }
  if (a.version !== b.version || a.updatedAt !== b.updatedAt) {
    return false
  }
  return ITEM_FIELD_EQUALS.every((equal) => equal(a, b))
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
      key === 'item' ? sameItem(prev.item, next.item) : Object.is(before[key], after[key])
    )
  )
}

export type BotItemRowAction = { kind: 'open' } | { kind: 'done' } | { kind: 'cancel' }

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
  const cancelLabel = t('bots.items.row.cancel', 'Cancel')
  const viewChangedLabel = t('codeTools.viewChangedFiles', 'View changed files')
  const workerChanges = useBotItemWorktreeChanges(item, bot ?? face)
  const question = !stale && !snoozed && item.status === 'needs_you' ? item.question : null
  const preview = bot && !stale && !snoozed && (question || item.status === 'working' || closed)
  const waitReason = item.status === 'waiting' ? botItemWaitOf(item) : null
  const waitTime = (at: number) => formatBotItemSnoozeTime(at, now)
  const fullWait =
    waitReason && waitReason.group !== 'missing'
      ? botItemWaitLine(waitReason, t, waitTime, true)
      : null
  const wait =
    fullWait && !compact && waitReason ? botItemWaitLine(waitReason, t, waitTime) : fullWait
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
      className={cn(
        'group/item relative flex min-w-0 items-start rounded-sm px-2 py-1 hover:bg-accent has-[:focus-visible]:bg-accent has-[[aria-expanded=true]]:bg-accent has-[[data-state=open]]:bg-accent',
        compact ? 'gap-0.5' : 'gap-2',
        selected && 'bg-accent'
      )}
    >
      <span className="group/check flex h-5 w-4 shrink-0 items-center justify-center">
        {compact ? null : (
          <span className={cn('flex', checkbox ? 'hidden' : 'group-hover/check:hidden')}>
            <BotItemStatusGlyph status={snoozed ? 'snoozed' : item.status} stale={stale} />
          </span>
        )}
        <Checkbox
          tabIndex={tabbable ? undefined : -1}
          aria-label={t('bots.items.row.select', 'Select {{title}}', { title: item.title })}
          checked={selected}
          className={cn(
            'size-3.5',
            !checkbox &&
              (compact
                ? 'hidden group-hover/item:flex group-has-[:focus-visible]/item:flex'
                : 'hidden group-hover/check:flex')
          )}
          onClick={(event) => {
            event.preventDefault()
            onSelect(item, !selected, event.shiftKey)
          }}
        />
      </span>
      {face ? <BotItemRowFace bot={face} /> : null}
      <div className="relative min-w-0 flex-1">
        <BotRowHoverCard
          decision={!!preview || !!question}
          card={
            preview ? (
              <BotItemDecisionPreview bot={bot} item={item} />
            ) : question ? (
              <BotItemQuestionCard title={item.title} question={question} />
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
            title={preview || question || wait ? undefined : item.title}
            aria-describedby={question || wait ? questionId : undefined}
            className="block w-full min-w-0 cursor-pointer rounded-sm text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onClick={() => onAction(item, { kind: 'open' })}
          >
            <span className="flex min-w-0 items-start">
              <BotItemNumberColumn number={item.number} compact={compact} />
              <span
                className={cn(
                  'min-w-0 flex-1',
                  compact && 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-2'
                )}
              >
                <span className={compact ? 'contents' : 'flex min-w-0 items-center gap-2'}>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-[13px] leading-5',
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
                  </span>
                  {/* Only open rows have hover actions, so only they give the age up to them. */}
                  <span
                    className={cn(
                      'flex shrink-0 items-center gap-2',
                      compact && 'min-w-8 justify-end',
                      !closed &&
                        'group-has-[:focus-visible]/item:invisible group-hover/item:invisible group-has-[[aria-expanded=true]]/item:invisible'
                    )}
                  >
                    {unseen ? (
                      <span aria-hidden className="size-1.5 rounded-full bg-foreground" />
                    ) : null}
                    {person ? (
                      <span className="max-w-28 truncate text-xs text-muted-foreground">
                        {person}
                      </span>
                    ) : null}
                    {snoozed && item.snoozedUntil !== null ? (
                      <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                        {t('bots.items.snooze.rowUntil', 'until {{when}}', {
                          when: formatBotItemSnoozeTime(item.snoozedUntil, now)
                        })}
                      </span>
                    ) : (
                      <span
                        className={cn(
                          'tabular-nums text-muted-foreground',
                          compact ? 'whitespace-nowrap text-2xs' : 'text-xs @max-[284px]:hidden'
                        )}
                      >
                        {formatUiShortTimeAgo(botItemActivityAt(item, now), intlLocale, now)}
                      </span>
                    )}
                  </span>
                </span>
                {/* Needs you items name the concrete verification check or decision question right on the row. */}
                {question ? <BotItemOwnerActionLine question={question} /> : null}
                {/* A group's list names the chat a row is from on a quiet second line. */}
                {wait || place ? (
                  <span className="flex min-w-0 gap-1.5 text-xs leading-4 text-muted-foreground">
                    {wait ? <span className="min-w-0 truncate">{wait}</span> : null}
                    {wait && place ? <span aria-hidden>·</span> : null}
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
        {closed ? null : (
          // Keep actions in the tab order so focus can move from the title to an action.
          <span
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
                  onClick={() => onAction(item, { kind: 'done' })}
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
                  aria-label={cancelLabel}
                  tabIndex={tabbable ? undefined : -1}
                  onClick={() => onAction(item, { kind: 'cancel' })}
                >
                  <X className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {cancelLabel}
              </TooltipContent>
            </Tooltip>
          </span>
        )}
      </div>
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

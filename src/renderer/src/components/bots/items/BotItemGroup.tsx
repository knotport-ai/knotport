import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import {
  BOT_ITEM_GROUP_ROWS,
  botItemGroupNextStep,
  botItemGroupPageStep,
  BOT_ITEM_GROUPS_FOLDED_BY_DEFAULT,
  isBotItemUnseen,
  type BotItemGroupId
} from '../../../../../shared/bots/bot-item-groups'
import { botNeedsYouCount } from '../../../../../shared/bots/bot-now'
import { botItemGroupName } from '../../../../../shared/bots/bot-item-status-name'
import type { BotItemWaitGroup } from '../../../../../shared/bots/bot-item-wait-reason'
import { shownRowCount } from '../../../../../shared/list-overflow'
import { botErrorMessage } from '../bot-presentation'
import { BotPanelSectionHeader } from '../BotPanelSection'
import { useBotPanelFold, type BotPanelFoldId } from '../use-bot-panel-fold'
import { BotNeedsYouSection, type BotNeedsYouAsks } from '../BotNeedsYouSection'
import { SharedTaskRequests, usePendingConnectorApprovals } from './SharedTaskRequests'
import { BotItemRow, type BotItemRowAction } from './BotItemRow'
import type { BotItemSnoozing } from './BotItemSnooze'
import { BotItemRowsWindow } from './BotItemRowsWindow'
import { BotItemWaitingGroups, type WaitingGroups } from './BotItemWaitingGroups'
import { useBotItemGroupBack } from './use-bot-item-group-back'
import type { BotItemsViewport } from './bot-items-viewport'
import type { ListOwner } from './bot-items-list-owner'
import type { BotItemsListProps } from './BotItemsList'
import { BotTaskHandoffRows, botTaskHandoffRowCount } from '../BotTaskHandoffRows'
import type { BotTaskHandoffs } from '../use-bot-task-handoffs'

const foldId = (id: BotItemGroupId): BotPanelFoldId => `items-${id}`
const NO_ASKS: BotNeedsYouAsks = { needs: [], stoppedForSignIn: [], itemOf: () => null }

export function BotItemGroup({
  id,
  compactNeedsYou = false,
  allClear,
  owner,
  waitingGroups,
  groups,
  closedTotal,
  onMoreClosed,
  now,
  focusUid,
  selected,
  onSelect,
  onAction,
  snoozing,
  onCancelAll,
  staleReason,
  olderCount,
  onClearOlder,
  asks = NO_ASKS,
  offline = false,
  focusFallback,
  viewport,
  handoffs
}: BotItemsListProps & {
  id: BotItemGroupId
  viewport: BotItemsViewport
  /** The items other bots hold for these, by item. */
  handoffs: BotTaskHandoffs
  owner: ListOwner
  waitingGroups: WaitingGroups
  selected: ReadonlySet<string>
  onSelect: (item: BotItem, on: boolean, range: boolean) => void
  onAction: (item: BotItem, action: BotItemRowAction) => void
  snoozing: BotItemSnoozing
  onCancelAll: (() => Promise<void>) | null
  staleReason: string
  /** The older deliveries Needs you can clear at once; 0 shows no such action. */
  olderCount: number
  onClearOlder: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const items = groups[id]
  const waiting = id === 'waiting'
  const placedOf = owner.placed
  const hasDetail = useCallback(
    (item: BotItem) => item.status === 'waiting' || Boolean(placedOf?.(item)),
    [placedOf]
  )
  const fold = useBotPanelFold(owner.foldKey, foldId(id))
  const foldedByDefault = BOT_ITEM_GROUPS_FOLDED_BY_DEFAULT.has(id)
  const open = foldedByDefault ? !fold.open : fold.open
  const setOpen = (next: boolean): void => fold.onOpenChange(foldedByDefault ? !next : next)
  const { mounted: bodyMounted, expanded: bodyExpanded } = useAnimatedCollapseOpen(open, 200)
  // The body clips fully only while it folds or unfolds. Open, it clips only sideways, so the rows
  // under a closing row stay visible while they wait to close the gap. Reduced motion has no
  // unfold transition to wait for.
  const reducedMotion = usePrefersReducedMotion()
  const [unfolding, setUnfolding] = useState(!open)
  if (!bodyExpanded && !unfolding) {
    setUnfolding(true)
  }
  const bodyClips = unfolding && !(bodyExpanded && reducedMotion)
  // Back's row, taken as the list mounts: past the five shown rows, the group shows down to it.
  const [focusIndex] = useState(() =>
    focusUid ? items.findIndex((item) => item.uid === focusUid) : -1
  )
  const [shown, setShown] = useState(Math.max(BOT_ITEM_GROUP_ROWS, focusIndex + 1))
  const [expandedWaiting, setExpandedWaiting] = useState<ReadonlySet<BotItemWaitGroup>>(() => {
    const group =
      waiting && focusUid
        ? waitingGroups.find(
            ({ rows }) =>
              rows.findIndex((item) => item.uid === focusUid) >=
              shownRowCount(rows.length, BOT_ITEM_GROUP_ROWS)
          )?.group
        : null
    return new Set(group ? [group] : [])
  })
  // A group whose row count changes (folding, Show more, rows coming or going while open, appearing or
  // emptying) moves the groups below, even with the list's height unchanged (rows aging from one group
  // into another): they measure again before it's painted. A folded group's count changes nothing;
  // other height changes reach them through the list's resize, a frame later.
  const total = id === 'closed' ? Math.max(closedTotal, items.length) : items.length
  const listed = waiting ? total : Math.min(items.length, shownRowCount(total, shown))
  const drawnRows = open ? (id === 'needs_you' ? items.length : listed) : -1
  const present = items.length > 0
  const hasAllClear = allClear != null
  const visibleWaitingGroups = waiting && open ? waitingGroups : null
  useLayoutEffect(
    () => viewport.flush(),
    [drawnRows, present, hasAllClear, visibleWaitingGroups, viewport]
  )
  // Only an open window draws rows: a folded group, or Needs you, copies none.
  const shownItems = useMemo(
    () => (bodyMounted && id !== 'needs_you' && !waiting ? items.slice(0, listed) : []),
    [bodyMounted, id, waiting, items, listed]
  )
  const section = useRef<HTMLElement | null>(null)
  const unfold = useLatestHandler(() => setOpen(true))
  const { backItem, backFocused, backRowRef } = useBotItemGroupBack({
    items,
    focusUid,
    focusIndex,
    shown: listed,
    open,
    unfold
  })
  const [confirming, setConfirming] = useState(false)
  const [reading, setReading] = useState(false)
  const [clearing, setClearing] = useState(false)
  const needsYou = id === 'needs_you'
  const approvalBot =
    needsYou && !offline && typeof owner.needBot !== 'function' ? owner.needBot : null
  const connectorApprovals = usePendingConnectorApprovals(approvalBot)
  const compact = (needsYou || waiting) && compactNeedsYou
  // Needs you counts the rows it lists, asks first; runs a sign-in stopped are context, not counted.
  const count = needsYou
    ? botNeedsYouCount(asks.needs.length + connectorApprovals.length, items.length)
    : total
  // A group's Needs you also says what its bots need elsewhere, which its count leaves out.
  const itemRow = (item: BotItem, tabbable?: boolean): React.JSX.Element => (
    <BotItemRow
      key={item.uid}
      item={item}
      stale={id === 'stale'}
      snoozed={id === 'snoozed'}
      snoozing={snoozing}
      unseen={isBotItemUnseen(item, owner.seenOf(item))}
      selected={selected.has(item.uid)}
      selecting={selected.size > 0}
      now={now}
      onSelect={onSelect}
      onAction={onAction}
      bot={owner.botOf(item)}
      face={owner.faces ? owner.botOf(item) : null}
      place={owner.placeOf(item)}
      person={owner.personOf(item)}
      // In a window, the window's slot is the list item and the Tab stop is chosen there.
      tabbable={tabbable}
      listItem={tabbable === undefined}
      compact={compact}
    />
  )
  const row = (item: BotItem, tabbable?: boolean): React.JSX.Element => {
    const given = handoffs.get(item.uid)
    return given ? (
      <Fragment key={item.uid}>
        {itemRow(item, tabbable)}
        <div className="pt-0.5 pl-8">
          <BotTaskHandoffRows hostId={owner.botOf(item).hostId} handoffs={given} />
        </div>
      </Fragment>
    ) : (
      itemRow(item, tabbable)
    )
  }
  const extraLines = useMemo(
    () =>
      handoffs.size > 0
        ? (item: BotItem) => botTaskHandoffRowCount(handoffs.get(item.uid) ?? [])
        : null,
    [handoffs]
  )
  const fresh =
    id === 'closed' ? items.filter((item) => isBotItemUnseen(item, owner.seenOf(item))) : []
  const more = total - listed
  const showMore = async (): Promise<void> => {
    const next = botItemGroupNextStep({
      shown,
      step: botItemGroupPageStep(shown, items.length),
      loaded: items.length,
      total
    })
    if (next.read && onMoreClosed && id === 'closed') {
      setReading(true)
      await onMoreClosed().catch((error: unknown) => toast.error(botErrorMessage(error)))
      setReading(false)
    }
    setShown(next.shown)
  }
  return count === 0 ? null : (
    <section ref={section} data-exit-motion-item="block" className="flex flex-col gap-0.5">
      <BotPanelSectionHeader
        title={botItemGroupName(id, t)}
        fold={{ open, onOpenChange: setOpen }}
        // Always show the count so open and folded sections have the same hierarchy.
        summary={
          <>
            {count}
            {!open && fresh.length > 0 ? (
              <span className="text-foreground">
                {' · '}
                {t('bots.items.group.new', '{{count}} new', { count: fresh.length })}
              </span>
            ) : null}
          </>
        }
        actions={
          onCancelAll && items.length > 0 ? (
            <Button variant="ghost" size="xs" className="h-6" onClick={() => setConfirming(true)}>
              {t('bots.items.stale.cancelAll', 'Cancel all')}
            </Button>
          ) : olderCount > 0 ? (
            <Button
              variant="ghost-muted"
              size="xs"
              className="h-6"
              disabled={clearing || offline}
              title={t(
                'bots.items.dismiss.olderHint',
                'Dismisses deliveries whose chat has since settled a later one, without notifying the bot'
              )}
              onClick={() => {
                setClearing(true)
                void onClearOlder().finally(() => setClearing(false))
              }}
            >
              {t('bots.items.dismiss.older', 'Clear older deliveries ({{count}})', {
                count: olderCount
              })}
            </Button>
          ) : null
        }
      />
      {confirming && onCancelAll ? (
        <div className="mx-1 my-1 flex flex-col gap-2 rounded-md bg-popover p-2.5 text-xs">
          <span className="font-medium text-foreground">
            {t('bots.items.stale.confirm', 'Cancel {{count}} stale items?', {
              count: items.length,
              defaultValue_one: 'Cancel {{count}} stale item?'
            })}
          </span>
          <span className="text-muted-foreground">
            {t(
              'bots.items.stale.confirmWhy',
              'Reason sent to the bot: “{{reason}}” Nothing is deleted.',
              {
                reason: staleReason
              }
            )}
          </span>
          <span className="flex justify-end gap-1">
            <Button variant="ghost" size="xs" onClick={() => setConfirming(false)}>
              {t('bots.items.cancel.keep', 'Keep')}
            </Button>
            <Button
              size="xs"
              onClick={() => {
                setConfirming(false)
                void onCancelAll()
              }}
            >
              {t('bots.items.cancel.confirmMany', 'Cancel {{count}}', { count: items.length })}
            </Button>
          </span>
        </div>
      ) : null}
      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-(--ease-out-strong) motion-reduce:transition-none',
          bodyExpanded
            ? 'grid-rows-[1fr] opacity-100'
            : 'grid-rows-[0fr] opacity-0 pointer-events-none'
        )}
        inert={!open || undefined}
        aria-hidden={!open || undefined}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && bodyExpanded) {
            setUnfolding(false)
          }
        }}
      >
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-col',
            bodyClips ? 'overflow-hidden' : 'overflow-x-clip'
          )}
        >
          {bodyMounted && needsYou ? (
            <div className="flex flex-col">
              {approvalBot && connectorApprovals.length > 0 ? (
                <SharedTaskRequests pendingFor={approvalBot.id} />
              ) : null}
              <BotNeedsYouSection
                compact={compact}
                backRow={backItem ? { uid: backItem.uid, ref: backRowRef } : null}
                bot={owner.needBot}
                asks={asks}
                items={items}
                renderItem={row}
                revealUid={focusUid}
                offline={offline}
                focusFallback={focusFallback}
              />
            </div>
          ) : bodyMounted && waiting ? (
            <BotItemWaitingGroups
              groups={waitingGroups}
              compact={compact}
              placed={placedOf ?? null}
              expanded={expandedWaiting}
              onToggle={(group) =>
                setExpandedWaiting((current) => {
                  const next = new Set(current)
                  if (!next.delete(group)) {
                    next.add(group)
                  }
                  return next
                })
              }
              viewport={viewport}
              extraLines={extraLines}
              renderRow={row}
              backUid={backItem?.uid ?? null}
              onBackFocused={backFocused}
              disabled={offline}
            />
          ) : bodyMounted ? (
            <>
              <BotItemRowsWindow
                items={shownItems}
                placed={id === 'stale' || id === 'snoozed' ? hasDetail : (placedOf ?? null)}
                viewport={viewport}
                extraLines={extraLines}
                label={botItemGroupName(id, t)}
                renderRow={row}
                backUid={backItem?.uid ?? null}
                onBackFocused={backFocused}
                disabled={offline}
              />
              {more > 0 ? (
                <button
                  type="button"
                  disabled={reading}
                  className="self-start py-0.5 pl-8 pr-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => void showMore()}
                >
                  {t('bots.items.group.showMore', 'Show {{count}} more', { count: more })}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </section>
  )
}

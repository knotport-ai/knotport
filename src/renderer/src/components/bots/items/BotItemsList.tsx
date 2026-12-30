// A bot's items in groups: Needs you (led by Knotport's asks) and In progress open; Planned, Snoozed, Stale
// and Closed folded. Each shows five rows, then Show N more. Checked rows get the floating pill; Stale's header
// cancels them all. Asks have no checkbox, so selection and ranges never reach them.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { Bot } from '../../../../../shared/bot-types'
import {
  formatBotItemNumber,
  type BotItem,
  type BotItemStatus
} from '../../../../../shared/bots/bot-items'
import { BOT_ITEM_GROUP_IDS, type BotItemGroups } from '../../../../../shared/bots/bot-item-groups'
import { botItemWaitOf, groupByBotItemWait } from '../../../../../shared/bots/bot-item-wait-reason'
import type { BotNeedsYouAsks } from '../BotNeedsYouSection'
import { botErrorMessage } from '../bot-presentation'
import { BotItemGroup } from './BotItemGroup'
import type { BotItemOlderDelivery } from '../../../../../shared/bots/bot-item-schema'
import type { BotItemRowAction } from './BotItemRow'
import { useBotItemStatusNotes } from './BotItemStatusNoteDialog'
import { BotItemSelectionPill } from './BotItemSelectionPill'
import {
  botItemsByBot,
  botTakesDismiss,
  dismissShownBotItems,
  setBotItemsStatus
} from './bot-item-bulk-writes'
import { useBotItemSnoozing } from './BotItemSnooze'
import { BOT_ITEMS_SCROLLER_ATTR, useBotItemsViewport } from './bot-items-viewport'
import { useBotTaskHandoffs } from '../use-bot-task-handoffs'
import { listOwner, type BotItemsListMembers } from './bot-items-list-owner'
import { useCardExitMotion } from '@/lib/card-exit-motion/use-card-exit-motion'
import { useExitingCards } from '@/lib/card-exit-motion/card-exit-removals'
import { botItemExitKey, botItemExitSignature, withoutExitingItems } from './bot-item-exits'

export type { BotItemsListMembers }

export type BotItemsListProps = {
  /** The single bot's Activity pane uses a more compact Needs you list. */
  compactNeedsYou?: boolean
  /** Status above the list, whose presence changes every windowed group’s offset. */
  allClear?: React.JSX.Element | null
  /** The bot whose items these are, or a group's members. */
  bot: Bot | BotItemsListMembers
  groups: BotItemGroups
  /** One bot's seen mark; a group's list reads its members'. */
  seenEventId: string
  /** Closed items on the host, past what is loaded; Show more reads them. */
  closedTotal: number
  onMoreClosed: (() => Promise<unknown>) | null
  /** Deliveries still waiting though their chat has since settled a later one, as the hosts name them. */
  olderDeliveries?: readonly BotItemOlderDelivery[]
  staleDays: number | null
  now: number
  /** The row to focus as the list shows (Back from its item): unfolded, shown and scrolled to. */
  focusUid?: string | null
  onOpen: (item: BotItem) => void
  /** Knotport's asks, leading Needs you; they show whatever the item read says. */
  asks?: BotNeedsYouAsks
  /** The host is offline: Needs you shows every row, its footer being off with the panel. */
  offline?: boolean
  /** Takes focus when a focused Needs you row leaves and no other row has a control. */
  focusFallback?: React.RefObject<HTMLElement | null>
  /** The panel's scroller, which a long group windows its rows against. */
  scroller?: React.RefObject<HTMLDivElement | null>
  /** Each row's person before its age (`botItemPersonMark`): the list shows everyone's. */
  personMark?: ((item: BotItem) => string | null) | null
}

export function BotItemsList(props: BotItemsListProps): React.JSX.Element {
  const { onOpen, scroller: panelScroller } = props
  // A row the owner just closed leaves at once; the host's next read places it where it belongs.
  const exiting = useExitingCards()
  const groups = useMemo(() => withoutExitingItems(props.groups, exiting), [props.groups, exiting])
  const leave = useCardExitMotion()
  const owner = listOwner(props.bot, props.seenEventId, props.personMark)
  const { botOf } = owner
  // Only a bot's own list: a group's or a conversation's names no other bot's work.
  const handoffs = useBotTaskHandoffs('botOf' in props.bot ? null : props.bot)
  const t = useTranslate()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const waitingGroups = useMemo(
    () => groupByBotItemWait(groups.waiting, botItemWaitOf),
    [groups.waiting]
  )
  const ordered = useMemo(
    () =>
      BOT_ITEM_GROUP_IDS.flatMap((id) =>
        id === 'waiting' ? waitingGroups.flatMap(({ rows }) => rows) : groups[id]
      ),
    [groups, waitingGroups]
  )
  // Every row's number column fits the widest number, so titles start in one column at #100 too.
  const numberColumn = useMemo(
    (): React.CSSProperties & { '--bot-item-number-chars': number } => ({
      '--bot-item-number-chars': ordered.reduce(
        (widest, item) => Math.max(widest, formatBotItemNumber(item.number).length),
        0
      )
    }),
    [ordered]
  )
  const selectedItems = useMemo(
    () => ordered.filter((item) => selected.has(item.uid)),
    [ordered, selected]
  )
  const snoozing = useBotItemSnoozing(botOf, () => setSelected(new Set()))
  // The scroller and this list, attached as the list mounts (before it's painted): the scroller by its
  // mark, since its own ref is set only after this list's effects. Nothing renders again for it.
  const listRef = useRef<HTMLDivElement | null>(null)
  const viewport = useBotItemsViewport()
  useLayoutEffect(() => {
    const list = listRef.current
    viewport.attach(
      panelScroller?.current ?? list?.closest<HTMLElement>(`[${BOT_ITEMS_SCROLLER_ATTR}]`) ?? null,
      list
    )
    viewport.flush()
    return () => viewport.attach(null, null)
  }, [viewport, panelScroller])

  const select = useLatestHandler((item: BotItem, on: boolean, range: boolean): void => {
    setSelected((current) => {
      const next = new Set(current)
      const from = anchor ? ordered.findIndex((entry) => entry.uid === anchor) : -1
      const to = ordered.findIndex((entry) => entry.uid === item.uid)
      const uids =
        range && from >= 0
          ? ordered.slice(Math.min(from, to), Math.max(from, to) + 1).map((entry) => entry.uid)
          : [item.uid]
      uids.forEach((uid) => (on ? next.add(uid) : next.delete(uid)))
      return next
    })
    setAnchor(item.uid)
  })

  const move = async (
    items: readonly BotItem[],
    to: BotItemStatus,
    reason?: string
  ): Promise<boolean> => {
    const moved = await Promise.allSettled(
      botItemsByBot(items, botOf).map(([ref, mine]) =>
        setBotItemsStatus(
          ref,
          mine.map((item) => item.uid),
          to,
          reason
        )
      )
    )
    // Each bot's host may refuse for its own reason, and a yes said again counts as an answer to it.
    const refused = new Set(
      moved.flatMap((each) => (each.status === 'rejected' ? [botErrorMessage(each.reason)] : []))
    )
    refused.forEach((why) => toast.error(why))
    if (refused.size > 0) {
      return false
    }
    setSelected(new Set())
    return true
  }

  const dismiss = async (items: readonly BotItem[]): Promise<boolean> => {
    try {
      await dismissShownBotItems(items, botOf)
      setSelected(new Set())
      return true
    } catch (error) {
      toast.error(botErrorMessage(error))
      return false
    }
  }

  // Those this list shows now, still waiting on the delivery the host named.
  const olderAsks = new Map(props.olderDeliveries?.map(({ uid, questionId }) => [uid, questionId]))
  const older =
    olderAsks.size === 0
      ? []
      : groups.needs_you.filter(
          (item) =>
            item.question?.eventId === (olderAsks.get(item.uid) ?? null) &&
            botTakesDismiss(botOf(item))
        )

  const notes = useBotItemStatusNotes((items, to, note) => void move(items, to, note))

  const act = useLatestHandler((item: BotItem, action: BotItemRowAction): void => {
    if (action.kind === 'open') {
      onOpen(item)
      return
    }
    // The row leaves in this task; a failed write brings it back.
    const restore = leave({
      from: action.from ?? null,
      action: action.kind,
      point: action.point,
      key: botItemExitKey(item),
      signature: botItemExitSignature(item)
    })
    const write =
      action.kind === 'done'
        ? move([item], 'done')
        : action.kind === 'dismiss'
          ? dismiss([item])
          : move([item], 'canceled')
    void write.then((ok) => (ok ? undefined : restore()))
  })

  const staleReason =
    props.staleDays === null
      ? ''
      : t('bots.items.stale.reason', 'No activity for {{count}} days.', { count: props.staleDays })
  return (
    <>
      {props.allClear}
      <div
        ref={listRef}
        data-exit-motion-scope=""
        className="flex flex-col gap-2"
        style={numberColumn}
        onKeyDown={(event) => event.key === 'Escape' && setSelected(new Set())}
      >
        {BOT_ITEM_GROUP_IDS.map((id) => (
          <BotItemGroup
            key={id}
            id={id}
            {...props}
            groups={groups}
            owner={owner}
            handoffs={handoffs}
            waitingGroups={waitingGroups}
            selected={selected}
            onSelect={select}
            onAction={act}
            snoozing={snoozing}
            viewport={viewport}
            onCancelAll={
              id === 'stale'
                ? async () => {
                    await move(groups.stale, 'canceled', staleReason)
                  }
                : null
            }
            staleReason={staleReason}
            olderCount={id === 'needs_you' ? older.length : 0}
            onClearOlder={async () => {
              await dismiss(older)
            }}
          />
        ))}
        {selectedItems.length > 0 ? (
          <BotItemSelectionPill
            items={selectedItems}
            snoozing={snoozing}
            botOf={botOf}
            onMove={(to) => notes.move(selectedItems, to)}
            onDismiss={(items) => void dismiss(items)}
            onClear={() => setSelected(new Set())}
          />
        ) : null}
        {notes.dialog}
        {snoozing.dialog}
      </div>
    </>
  )
}

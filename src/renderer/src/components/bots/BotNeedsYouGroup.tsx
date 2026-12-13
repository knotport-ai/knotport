// Needs you's groups: Decide (Knotport's asks, the runs a sign-in stopped, then the items whose ask is
// a decision), Verify (the items to check) and Other (items whose kind is unknown), each folding on its own.
import { useId, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  botItemOwnerActionGroupName,
  groupByBotItemOwnerAction,
  resolveBotItemOwnerActionFromQuestion,
  type BotItemOwnerActionGroup,
  type BotItemOwnerActionKind
} from '../../../../shared/bots/bot-item-owner-action'
import { NEEDS_YOU_CAP, needsYouFold } from '../../../../shared/bots/needs-you-fold'
import type { StoppedForSignIn } from './BotNeedRow'
import { useApprovalReports } from './use-approval-reports'
import { needsYouFooterKey } from './use-needs-you-focus'
import type { BotNeedView } from './use-bot-now'
import type { BotItemWaitGroup } from '../../../../shared/bots/bot-item-wait-reason'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'

type NeedsYouRow =
  | { key: string; approval: boolean; need: BotNeedView }
  | { key: string; approval: false; stopped: StoppedForSignIn }
  | { key: string; approval: false; item: BotItem; intent: BotItemOwnerActionKind | null }

/** A worker's own dot says it waits on a permission; a chat's prompt says so once read; a paired
 *  server's card always asks for one. */
function knownApproval(need: BotNeedView): boolean {
  return (
    need.kind === 'paired-ask' ||
    (need.kind === 'session' && need.row.kind === 'worker' && need.row.dot === 'permission')
  )
}

/** Knotport's asks, and the runs a sign-in stopped, are all the owner's to decide. */
const rowIntent = (row: NeedsYouRow): BotItemOwnerActionKind | null =>
  'item' in row ? row.intent : 'decision'

const itemKey = (uid: string): string => `item:${uid}`
const NO_GROUPS: ReadonlySet<BotItemOwnerActionGroup> = new Set()

/** The rows in their groups, each folded to its own five unless its Show N more was used. */
export function useNeedsYouGroups({
  needs,
  stoppedForSignIn,
  items,
  revealUid,
  offline,
  focusedKey
}: {
  needs: readonly BotNeedView[]
  stoppedForSignIn: readonly StoppedForSignIn[]
  items: readonly BotItem[]
  revealUid: string | null
  offline: boolean
  focusedKey: string | null
}) {
  const { approvals, report: onApproval } = useApprovalReports()
  const rows = useMemo<NeedsYouRow[]>(
    () => [
      ...needs.map((need) => ({
        key: need.key,
        approval: approvals.has(need.key) || knownApproval(need),
        need
      })),
      ...stoppedForSignIn.map((row) => ({
        key: `stopped:${row.key}`,
        approval: false as const,
        stopped: row
      })),
      ...items.map((item) => ({
        key: itemKey(item.uid),
        approval: false as const,
        item,
        intent: item.question ? resolveBotItemOwnerActionFromQuestion(item.question).intent : null
      }))
    ],
    [needs, stoppedForSignIn, items, approvals]
  )
  const groups = useMemo(() => groupByBotItemOwnerAction(rows, rowIntent), [rows])
  // The groups whose Show N more was used; Back's row opens its own group when it sits past the cap.
  const [expanded, setExpanded] = useState<ReadonlySet<BotItemOwnerActionGroup>>(() => {
    const key = revealUid ? itemKey(revealUid) : null
    for (const entry of groups) {
      if (entry.rows.findIndex((row) => row.key === key) >= NEEDS_YOU_CAP) {
        return new Set([entry.group])
      }
    }
    return NO_GROUPS
  })
  const folds = groups.map((entry) => ({
    ...entry,
    fold: needsYouFold(entry.rows, {
      expanded: expanded.has(entry.group),
      focusedKey,
      showAll: offline
    })
  }))
  // A group with too few rows to fold (or none) starts folded again when they grow back. Offline shows
  // every row for now, so an opened group stays open for when the host is back.
  const stillFolding = offline
    ? expanded
    : new Set(
        folds.filter((entry) => expanded.has(entry.group) && entry.fold.folds).map((e) => e.group)
      )
  if (stillFolding.size !== expanded.size) {
    setExpanded(stillFolding)
  }
  return {
    folds,
    onApproval,
    showMore: (group: BotItemOwnerActionGroup) => setExpanded(new Set([...expanded, group]))
  }
}

/** One of Needs you's groups: its name and count over its rows, then its own Show N more. */
type GroupPresentation =
  | { group: BotItemOwnerActionGroup; waiting?: never }
  | {
      group?: never
      waiting: {
        category: BotItemWaitGroup
        label: string
        expanded: boolean
        disabled?: boolean
      }
    }

export function NeedsYouGroup({
  group,
  count,
  hidden,
  compact,
  itemStatus,
  waiting,
  onShowMore,
  children
}: GroupPresentation & {
  count: number
  hidden: number
  compact: boolean
  itemStatus: boolean
  onShowMore: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const nameId = useId()
  const rowsId = useId()
  const showingMore = waiting?.expanded === true
  return (
    <>
      <div
        data-needs-you-group={group}
        data-wait-group={waiting?.category}
        className={cn(
          'flex h-6 min-w-0 gap-1.5 pr-2 text-2xs select-none',
          compact ? 'mt-2 items-center pl-2 first:mt-0' : 'items-end gap-1 pb-0.5 pl-8'
        )}
      >
        {itemStatus ? <BotItemStatusGlyph status={waiting ? 'waiting' : 'needs_you'} /> : null}
        <span id={nameId} className="truncate font-semibold text-muted-foreground/80">
          {waiting ? waiting.label : botItemOwnerActionGroupName(group, t)}
        </span>
        {count > 0 ? <span className="tabular-nums text-muted-foreground">{count}</span> : null}
      </div>
      <div
        id={rowsId}
        role={waiting ? undefined : 'list'}
        aria-labelledby={waiting ? undefined : nameId}
        className="contents"
      >
        {children}
      </div>
      {hidden > 0 ? (
        <div
          data-need-key={group === undefined ? undefined : needsYouFooterKey(group)}
          className="flex"
        >
          <button
            type="button"
            aria-expanded={showingMore}
            disabled={waiting?.disabled}
            aria-controls={compact ? rowsId : undefined}
            onClick={onShowMore}
            className={cn(
              'py-0.5 pr-2 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              compact ? 'inline-flex h-6 items-center gap-1 rounded-sm pl-2' : 'pl-8'
            )}
          >
            {showingMore
              ? t('bots.chats.showFewer', 'Show fewer')
              : t('bots.items.group.showMore', 'Show {{count}} more', { count: hidden })}
            {compact ? (
              <ChevronDown aria-hidden className={cn('size-3', showingMore && 'rotate-180')} />
            ) : null}
          </button>
        </div>
      ) : null}
    </>
  )
}

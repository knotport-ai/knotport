// Where the desktop window draws one-line rows close (`nativeChatActivityEdges` says which rows are
// ones): two that meet sit 6 px apart, wherever a slot or turn boundary falls between them. A turn's
// opened pull request line counts as one too. Anything else (a bubble, the agent's words, a turn's
// bar or diff) keeps the full row gap. A slot that meets the one-line row above is born pulled up
// into the row gap, so its estimate is right from the first draw.
import {
  nativeChatActivityEdges,
  type NativeChatActivityEdges
} from '../../../../../../shared/native-chat/transcript/events/native-chat-activity-rows'
import {
  NATIVE_CHAT_ROW_GAP_PX,
  nativeChatMetricsDrawOnlyWork,
  nativeChatMetricsDrawProse,
  nativeChatMetricsEndOnWork,
  nativeChatRowContentMetrics,
  type NativeChatRowTypography
} from '../../viewport/virtualization/native-chat-row-height-estimate'
import type { NativeChatTimedRow } from './native-chat-timed-rows'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'

/** The space between two one-line rows that meet, as `gap-1.5` draws it. */
export const NATIVE_CHAT_ACTIVITY_ROW_GAP_PX = 6

const NO_EDGES: NativeChatActivityEdges = { top: false, bottom: false }

/** Whether the slot's first and last drawn things are one-line activity rows. */
function activityEdges(slot: NativeChatTranscriptSlot | undefined): NativeChatActivityEdges {
  if (
    slot?.kind !== 'message' ||
    !slot.drawsMessage ||
    slot.folded ||
    slot.receipt !== undefined ||
    slot.workRun !== undefined
  ) {
    return NO_EDGES
  }
  const members = slot.itemNotes ?? [slot.message]
  // A strip is one line whatever it holds.
  const edges = slot.updates
    ? { top: true, bottom: true }
    : {
        top: nativeChatActivityEdges(members[0]!).top,
        bottom: nativeChatActivityEdges(members.at(-1)!).bottom
      }
  const bar = slot.status !== undefined
  return {
    top: edges.top && !(bar && slot.statusAbove),
    // The opened pull request line is drawn last, under the bar and diff.
    bottom:
      slot.openedPullRequests !== undefined ||
      (edges.bottom && !(bar && !slot.statusAbove) && slot.turnDiff === undefined)
  }
}

/** Whether the slot's last drawn part is its turn bar, whose own join (`barJoinsBelow`) sets the
 *  gap under it: a bar under its row, or one above a row that draws nothing else. */
export function nativeChatSlotEndsOnBar(slot: NativeChatMessageSlot): boolean {
  return (
    slot.status !== undefined &&
    (slot.statusAbove !== true || !slot.drawsMessage) &&
    slot.turnDiff === undefined &&
    slot.openedPullRequests === undefined
  )
}

/** Whether the slot's own row is the last thing it draws, so what follows meets that row. */
function endsOnRow(slot: NativeChatMessageSlot): boolean {
  return (
    slot.drawsMessage &&
    slot.receipt === undefined &&
    // A bar above the row leaves it ending on the row; one under the message ends it on the bar.
    (slot.status === undefined || slot.statusAbove === true) &&
    slot.turnDiff === undefined &&
    slot.openedPullRequests === undefined
  )
}

/** Whether, in an open turn, work meets a reply's words between the two rows: one block ends there. */
function wordsMeetWork(
  slot: NativeChatMessageSlot,
  next: NativeChatMessageSlot,
  typography: NativeChatRowTypography | undefined
): boolean {
  if (!endsOnRow(slot)) {
    return false
  }
  const above = nativeChatRowContentMetrics(slot.message, typography)
  const below = nativeChatRowContentMetrics(next.message, typography)
  return nativeChatMetricsEndOnWork(above)
    ? nativeChatMetricsDrawProse(below)
    : nativeChatMetricsDrawProse(above) && nativeChatMetricsDrawOnlyWork(below)
}

/** Whether the transcript's last drawn row is work or its turn's bar, which the live line under it
 *  sits the small gap from. */
export function nativeChatFootJoinsAbove(
  last: NativeChatTranscriptSlot | undefined,
  typography: NativeChatRowTypography | undefined
): boolean {
  return (
    last?.kind === 'message' &&
    (nativeChatSlotEndsOnBar(last) ||
      (endsOnRow(last) &&
        nativeChatMetricsEndOnWork(nativeChatRowContentMetrics(last.message, typography))))
  )
}

/** Marks each drawn turn row followed by another assistant/reasoning step in the same turn
 *  (`continuesTurn`), and of those the ones that still end a block (`endsBlock`): the person's
 *  prompt, a row ending on its bar, and in an open turn (`turnIsOpen`) words and work that meet. */
export function markNativeChatTurnContinuations(
  slots: readonly NativeChatTranscriptSlot[],
  turnIsOpen: (turnKey: string) => boolean,
  typography: NativeChatRowTypography | undefined
): void {
  for (let index = 0; index < slots.length - 1; index += 1) {
    const slot = slots[index]!
    const next = slots[index + 1]!
    if (
      slot.kind === 'message' &&
      next.kind === 'message' &&
      slot.turnKey !== undefined &&
      next.turnKey === slot.turnKey &&
      // The agent's own next step, not a notice or task row that trails its answer.
      (next.message.role === 'assistant' || next.message.role === 'reasoning') &&
      next.drawsMessage &&
      next.leaving !== 'row'
    ) {
      slot.continuesTurn = true
      if (
        slot.message.role === 'user' ||
        nativeChatSlotEndsOnBar(slot) ||
        (turnIsOpen(slot.turnKey) && wordsMeetWork(slot, next, typography))
      ) {
        slot.endsBlock = true
      }
    }
  }
}

/** How far the row under a continuing one is pulled up, as `-mb-2` draws it. */
export const NATIVE_CHAT_CONTINUATION_PULL_PX = 8

/** Whether the turn's next step sits the small gap below the slot. A row that holds its response's
 *  actions keeps the gap whole, and so does one whose last part ends a block. */
export function nativeChatSlotPullsNextUp(
  slot: Pick<
    NativeChatMessageSlot,
    'continuesTurn' | 'endsBlock' | 'endsResponse' | 'activeTurnIsWorking'
  >
): boolean {
  return (
    slot.continuesTurn === true &&
    slot.endsBlock !== true &&
    !(slot.endsResponse === true && !slot.activeTurnIsWorking)
  )
}

/** Shortens each continuing slot's estimate by what its row is drawn short of its height. */
export function pullUpNativeChatTurnContinuations(
  slots: readonly NativeChatTranscriptSlot[],
  typography: NativeChatRowTypography | undefined
): void {
  for (const slot of slots) {
    if (slot.kind === 'message' && nativeChatSlotPullsNextUp(slot)) {
      slot.estimatedHeight -= NATIVE_CHAT_CONTINUATION_PULL_PX * (typography?.spacingScale ?? 1)
    }
  }
}

/** Marks each slot that opens on an activity row right below another (`followsActivity`). */
export function markNativeChatActivityJoins(
  slots: readonly NativeChatTranscriptSlot[],
  typography: NativeChatRowTypography | undefined
): void {
  const pulledUp =
    (NATIVE_CHAT_ROW_GAP_PX - NATIVE_CHAT_ACTIVITY_ROW_GAP_PX) * (typography?.spacingScale ?? 1)
  let previousBottom = false
  for (const slot of slots) {
    const edges = activityEdges(slot)
    if (slot.kind === 'message' && previousBottom && edges.top) {
      slot.followsActivity = true
      slot.estimatedHeight -= pulledUp
    }
    previousBottom = edges.bottom
  }
}

/**
 * Whether a slot that opens on an activity row draws pulled up against the one above. Only when row
 * meets row: a timed row drawn under the slot before (an approval card) or the "New" marker on
 * this row keeps the whole row gap. A row that fades out whole keeps it too, as its negative margin
 * would pass through to the window's wrapper rather than shorten the row.
 */
export function nativeChatSlotJoinsActivityAbove({
  slot,
  previous,
  timedRowsAfter,
  markerKey,
  leavesWhole
}: {
  slot: NativeChatTranscriptSlot
  previous: NativeChatTranscriptSlot | undefined
  timedRowsAfter: ReadonlyMap<string, readonly NativeChatTimedRow[]> | undefined
  markerKey: string | undefined
  leavesWhole: boolean
}): boolean {
  if (slot.kind !== 'message' || slot.followsActivity !== true || leavesWhole) {
    return false
  }
  if (previous?.kind !== 'message') {
    return false
  }
  // The "New" line draws above its own row only, so the row below that one still joins it.
  if (markerKey === slot.message.id) {
    return false
  }
  return !(previous.itemNotes ?? previous.updates ?? [previous.message]).some(
    (member) => (timedRowsAfter?.get(member.id)?.length ?? 0) > 0
  )
}

/**
 * Consecutive pending busy-bot follow-up pills pull slightly closer (~10 px gap) so rapid
 * bursts read as a calm stack rather than spaced-out turns.
 */
export function nativeChatSlotJoinsWaitingAbove({
  slot,
  previous,
  timedRowsAfter,
  markerKey,
  leavesWhole
}: {
  slot: NativeChatTranscriptSlot
  previous: NativeChatTranscriptSlot | undefined
  timedRowsAfter: ReadonlyMap<string, readonly NativeChatTimedRow[]> | undefined
  markerKey: string | undefined
  leavesWhole: boolean
}): boolean {
  if (
    slot.kind !== 'message' ||
    slot.message.botFollowUp?.waiting !== true ||
    leavesWhole ||
    previous?.kind !== 'message' ||
    previous.message.botFollowUp?.waiting !== true
  ) {
    return false
  }
  if (markerKey === slot.message.id) {
    return false
  }
  return !(previous.itemNotes ?? previous.updates ?? [previous.message]).some(
    (member) => (timedRowsAfter?.get(member.id)?.length ?? 0) > 0
  )
}

// Background updates that follow one another draw as one row, in the order they came: `updates`, oldest
// first, the slot's own message included. A settled turn's updates follow one another wherever they
// came in it (`native-chat-settled-turn-updates`). A lone update keeps its own line. The strip keeps its first
// row's slot and key, so a lone update turns into it in place when a second arrives. A phone that asks
// for the chat's presentation gets the updates folded in the order they came, without gathering a settled
// turn's; one that doesn't has them by item (`groupBotStatusRows`).
import { nativeChatFoldsWithUpdates } from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-background-updates'
import type { NativeChatBotAskedItem } from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import {
  readBotStatusFacts,
  type BotStatusFacts
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-groups'
import { nativeChatBotItemNoteClusters } from '../../bot-items/native-chat-bot-item-note-clusters'
import { isHiddenBotRequestMail, nativeChatBotTimedAnchors } from './native-chat-bot-chat-folds'
import { nativeChatSettledTurnUpdates } from './native-chat-settled-turn-updates'
import { nativeChatUpdateStripHeight } from '../../viewport/virtualization/native-chat-row-height-estimate'
import { nativeChatRowShowsItem } from './native-chat-item-target'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'

/** `joins` the updates around it; `ends` them and keeps its own row (a person's words, the agent's
 *  reply, a turn's bar, an ask, a failure); `skips`: already shown elsewhere, so it draws nothing here
 *  and the updates go on past it. */
type StripPlace = 'joins' | 'ends' | 'skips'

type StripInput = Pick<
  NativeChatTranscriptSlotsInput,
  | 'botChat'
  | 'messages'
  | 'workers'
  | 'typography'
  | 'foldedRequestMail'
  | 'timedRows'
  | 'unfoldBotUpdates'
  | 'revealedBotItemUid'
  | 'expandedTurnKeys'
> & {
  /** Turns that ended with a known duration. */
  settledTurnKeys: ReadonlySet<string>
}

/** A drawn row with nothing of its own around it (a bar, a diff, a receipt). A silent turn's bar that
 *  is fading out is as good as gone: the strip forms with it still going, in one move instead of two. */
function drawsOnlyItsRow(slot: NativeChatTranscriptSlot): slot is NativeChatMessageSlot {
  return (
    slot.kind === 'message' &&
    slot.drawsMessage &&
    !slot.folded &&
    (slot.leaving === 'bar'
      ? !slot.statusAbove
      : slot.leaving === undefined && slot.status === undefined) &&
    slot.receipt === undefined &&
    slot.turnDiff === undefined &&
    slot.openedPullRequests === undefined &&
    slot.workRun === undefined &&
    slot.itemNotes === undefined &&
    slot.needsYou === undefined
  )
}

function stripPlaces(
  timedAnchors: ReadonlySet<string | null>,
  input: StripInput,
  facts: () => BotStatusFacts
): (slot: NativeChatTranscriptSlot) => StripPlace {
  const { botChat, foldedRequestMail, unfoldBotUpdates, revealedBotItemUid } = input
  return (slot) => {
    if (!drawsOnlyItsRow(slot)) {
      return 'ends'
    }
    const { message } = slot
    if (
      timedAnchors.has(message.id) ||
      (revealedBotItemUid && nativeChatRowShowsItem(message, slot.needsYou, revealedBotItemUid))
    ) {
      return 'ends'
    }
    if (message.answeredAsks) {
      return 'joins'
    }
    if (!nativeChatFoldsWithUpdates(message, botChat, facts)) {
      return 'ends'
    }
    // Its request card already shows this mail.
    return !unfoldBotUpdates && isHiddenBotRequestMail(message, foldedRequestMail)
      ? 'skips'
      : 'joins'
  }
}

function stripSlot(
  members: readonly NativeChatMessageSlot[],
  facts: BotStatusFacts,
  { botChat, typography }: StripInput
): NativeChatMessageSlot {
  const head = members[0]!
  const updates = members.map(({ message }) => message)
  const { status, leaving } = members.findLast((member) => member.leaving) ?? head
  return {
    ...head,
    updates,
    status,
    leaving,
    ...(botChat
      ? { workerEndIds: new Set(updates.filter(facts.endsWorker).map((update) => update.id)) }
      : {}),
    botUpdateKey: head.message.id,
    trailingRun: members.some((member) => member.trailingRun),
    estimatedHeight: nativeChatUpdateStripHeight(head.statusAbove === true && !leaving, typography)
  }
}

/** Slots with each run of two updates or more in the first one's slot. */
function nativeChatUpdateStrips(
  drawn: readonly NativeChatTranscriptSlot[],
  input: StripInput
): NativeChatTranscriptSlot[] {
  // Read once a chat has an update to place, so one with none pays nothing.
  let read: BotStatusFacts | undefined
  const facts = (): BotStatusFacts =>
    (read ??= readBotStatusFacts(input.messages, input.workers ?? []))
  const timedAnchors = nativeChatBotTimedAnchors(
    input.timedRows?.length
      ? drawn.flatMap((slot) => (slot.kind === 'message' ? [slot.message] : []))
      : [],
    input.timedRows
  )
  const placeInRun = stripPlaces(timedAnchors, input, facts)
  const { slots, gathered } = nativeChatSettledTurnUpdates(drawn, {
    gathers: (turnKey) =>
      !input.unfoldBotUpdates &&
      input.settledTurnKeys.has(turnKey) &&
      !input.expandedTurnKeys.has(turnKey),
    joins: (slot) => placeInRun(slot) === 'joins',
    skips: (slot) => placeInRun(slot) === 'skips',
    drawsOnlyItsRow,
    isTimedAnchor: ({ message }) => timedAnchors.has(message.id)
  })
  const placeOf = (slot: NativeChatTranscriptSlot): StripPlace =>
    gathered.has(slot) ? 'joins' : placeInRun(slot)
  const result: NativeChatTranscriptSlot[] = []
  let members: NativeChatMessageSlot[] = []
  // What the open run passed over, with the member count each was passed at.
  let passed: { at: number; slot: NativeChatTranscriptSlot }[] = []
  const lone = (slot: NativeChatMessageSlot): NativeChatMessageSlot => ({
    ...slot,
    botUpdateKey: slot.message.id,
    ...(input.botChat && !input.unfoldBotUpdates && facts().endsWorker(slot.message)
      ? { endsWorker: true }
      : {})
  })
  const settle = (): void => {
    if (members.length > 1) {
      result.push(stripSlot(members, facts(), input))
    } else {
      // A bot's chat drops the row its request card stands for; elsewhere it keeps its place.
      const before = input.botChat ? [] : passed.filter(({ at }) => at === 0)
      const after = input.botChat ? [] : passed.filter(({ at }) => at > 0)
      result.push(
        ...before.map(({ slot }) => slot),
        ...members.map(lone),
        ...after.map(({ slot }) => slot)
      )
    }
    members = []
    passed = []
  }
  for (const slot of slots) {
    const place = placeOf(slot)
    if (place === 'joins' && slot.kind === 'message') {
      // Its turn's bar, drawn above it, parts it from the updates before.
      if (slot.statusAbove && slot.status && !slot.leaving) {
        settle()
      }
      members.push(slot)
      if (input.unfoldBotUpdates) {
        settle()
      }
    } else if (place === 'skips') {
      passed.push({ at: members.length, slot })
    } else {
      settle()
      result.push(
        input.botChat &&
          !input.unfoldBotUpdates &&
          slot.kind === 'message' &&
          facts().endsWorker(slot.message)
          ? { ...slot, endsWorker: true }
          : slot
      )
    }
  }
  settle()
  return result
}

/** How drawn slots group. A bot's chat shows its open asks as cards; every chat folds its background
 *  updates; and outside a bot's chat the quiet item notes left over sit close together. */
export function nativeChatGroupedSlots(
  slots: readonly NativeChatTranscriptSlot[],
  input: StripInput,
  decisions: ReadonlyMap<string, readonly NativeChatBotAskedItem[]>
): NativeChatTranscriptSlot[] {
  if (!input.botChat) {
    return nativeChatBotItemNoteClusters(nativeChatUpdateStrips(slots, input), input.typography)
  }
  return nativeChatUpdateStrips(
    slots.map((slot) => {
      const needsYou =
        slot.kind === 'message' && slot.drawsMessage ? decisions.get(slot.message.id) : undefined
      return needsYou?.length ? { ...slot, needsYou } : slot
    }),
    input
  )
}

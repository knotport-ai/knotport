// Background updates that follow one another draw as one row, in the order they came: `updates`, oldest
// first, the slot's own message included. A lone update keeps its own line. The strip keeps its first
// row's slot and key, so a lone update turns into it in place when a second arrives. Only this window
// groups this way; the phone's gateway groups by item (`groupBotStatusRows`).
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  nativeChatBotChatRowKind,
  type NativeChatBotAskedItem
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import {
  readBotStatusFacts,
  tellsBotWorkerFailed,
  type BotStatusFacts
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-groups'
import { mergedRunFailures } from '../../../../../../shared/native-chat/transcript/events/native-chat-event-plan'
import { nativeChatBotItemNoteClusters } from '../../bot-items/native-chat-bot-item-note-clusters'
import { isHiddenBotRequestMail, nativeChatBotTimedAnchors } from './native-chat-bot-chat-folds'
import { nativeChatRowShowsItem } from './native-chat-item-target'
import { isNativeChatPersonsMail } from './native-chat-persons-mail'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'

/** The strip's one row: the room a lone update's line takes, so becoming a strip moves nothing. */
const UPDATE_STRIP_PX = 24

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
>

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

/** Outside a bot's chat an agent's item bookkeeping draws too, as quiet lines that fold with the rest.
 *  The owner's own changes never do, nor does what a person sent through another agent. */
function isBackgroundUpdate(message: NativeChatMessage, botChat: boolean | undefined): boolean {
  if (isNativeChatPersonsMail(message)) {
    return false
  }
  const kind = nativeChatBotChatRowKind(message)
  return kind === 'update' || (!botChat && kind === 'hidden' && message.botItemNote?.by !== 'owner')
}

function stripPlaces(
  slots: readonly NativeChatTranscriptSlot[],
  input: StripInput,
  facts: () => BotStatusFacts
): (slot: NativeChatTranscriptSlot) => StripPlace {
  const { botChat, timedRows, foldedRequestMail, unfoldBotUpdates, revealedBotItemUid } = input
  const timedAnchors = nativeChatBotTimedAnchors(
    timedRows?.length
      ? slots.flatMap((slot) => (slot.kind === 'message' ? [slot.message] : []))
      : [],
    timedRows
  )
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
    if (
      !isBackgroundUpdate(message, botChat) ||
      mergedRunFailures(message) !== undefined ||
      tellsBotWorkerFailed(message, facts())
    ) {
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
  const { status, leaving } = members.findLast((member) => member.leaving) ?? {}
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
    estimatedHeight: UPDATE_STRIP_PX * (typography?.spacingScale ?? 1)
  }
}

/** Slots with each run of two updates or more in the first one's slot. */
function nativeChatUpdateStrips(
  slots: readonly NativeChatTranscriptSlot[],
  input: StripInput
): NativeChatTranscriptSlot[] {
  // Read once a chat has an update to place, so one with none pays nothing.
  let read: BotStatusFacts | undefined
  const facts = (): BotStatusFacts =>
    (read ??= readBotStatusFacts(input.messages, input.workers ?? []))
  const placeOf = stripPlaces(slots, input, facts)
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

// Once a turn settles and its steps fold behind its bar, the updates left standing between the rows it
// keeps draw as one strip right under the bar. What the turn leaves the reader (its replies, changed
// files, pull requests, questions, failures) keeps its row and place. A turn the reader holds open
// keeps every row where it came.
import {
  nativeChatRosterRowAgents,
  nativeChatSubagentHeadUpdate,
  nativeChatSubagentIsSettled
} from '../../subagents/native-chat-subagent-update'
import { isNativeChatPersonsMail } from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-persons-mail'
import type {
  NativeChatMessageSlot,
  NativeChatSubagentHeadSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slot-types'

/** A subagent's head as the slot of a fold's member. */
function subagentHeadMember(slot: NativeChatSubagentHeadSlot): NativeChatMessageSlot {
  return {
    kind: 'message',
    message: nativeChatSubagentHeadUpdate(slot),
    turnKey: slot.turnKey,
    activeTurnIsWorking: false,
    trailingRun: false,
    receipt: undefined,
    status: undefined,
    folded: false,
    drawsMessage: true,
    turnFolds: false,
    turnDiff: undefined,
    estimatedHeight: slot.estimatedHeight
  }
}

function isSettledRoster({ message }: NativeChatMessageSlot): boolean {
  const agents = nativeChatRosterRowAgents(message)
  return agents.length > 0 && agents.every(nativeChatSubagentIsSettled)
}

/** What a person said: the updates after it stay after it. */
function isPersonsWords({ message }: NativeChatMessageSlot): boolean {
  return (
    isNativeChatPersonsMail(message) ||
    (message.role === 'user' && message.from === undefined && message.automationRun === undefined)
  )
}

function withoutBar(slot: NativeChatMessageSlot): NativeChatMessageSlot {
  return { ...slot, status: undefined, statusAbove: false }
}

/** `slots` with each gathered turn's updates side by side under its bar, and which slots those are. */
export function nativeChatSettledTurnUpdates(
  slots: readonly NativeChatTranscriptSlot[],
  {
    gathers,
    joins,
    skips,
    drawsOnlyItsRow,
    isTimedAnchor
  }: {
    /** Whether the turn has settled with its steps folded. */
    gathers: (turnKey: string) => boolean
    /** Whether a row is a background update. */
    joins: (slot: NativeChatMessageSlot) => boolean
    /** Whether a row is shown elsewhere, so it moves along with the updates and draws nothing. */
    skips: (slot: NativeChatMessageSlot) => boolean
    drawsOnlyItsRow: (slot: NativeChatTranscriptSlot) => slot is NativeChatMessageSlot
    /** Whether a row from outside the conversation is drawn under this one. */
    isTimedAnchor: (slot: NativeChatMessageSlot) => boolean
  }
): { slots: readonly NativeChatTranscriptSlot[]; gathered: ReadonlySet<NativeChatTranscriptSlot> } {
  const gathered = new Set<NativeChatTranscriptSlot>()
  const result: NativeChatTranscriptSlot[] = []
  // The rows below a turn's bar, up to what a person says next or another turn's row.
  let block: { turnKey: string; rows: NativeChatTranscriptSlot[] } | null = null

  const memberOf = (slot: NativeChatTranscriptSlot): NativeChatMessageSlot | null => {
    if (slot.kind === 'subagent') {
      return nativeChatSubagentIsSettled(slot.entry) ? subagentHeadMember(slot) : null
    }
    // A bar above the turn's first row stays above the strip that row begins.
    const row = slot.statusAbove && slot.leaving === undefined ? withoutBar(slot) : slot
    return drawsOnlyItsRow(row) && (joins(row) || (!isTimedAnchor(row) && isSettledRoster(row)))
      ? slot
      : null
  }
  const close = (): void => {
    if (!block) {
      return
    }
    const members: NativeChatTranscriptSlot[] = []
    const rest: NativeChatTranscriptSlot[] = []
    const joined: NativeChatMessageSlot[] = []
    for (const slot of block.rows) {
      const member = memberOf(slot)
      if (member) {
        members.push(member)
        joined.push(member)
      } else {
        ;(slot.kind === 'message' && skips(slot) ? members : rest).push(slot)
      }
    }
    // A lone update has nothing to join, so it keeps its place.
    if (joined.length > 1) {
      joined.forEach((slot) => gathered.add(slot))
      result.push(...members, ...rest)
    } else {
      result.push(...block.rows)
    }
    block = null
  }

  for (const slot of slots) {
    // A head with no turn of its own stands in the one around it.
    if (block && slot.turnKey !== block.turnKey && (slot.kind === 'message' || slot.turnKey)) {
      close()
    }
    if (slot.kind === 'subagent') {
      ;(block?.rows ?? result).push(slot)
      continue
    }
    const { turnKey } = slot
    const opens =
      turnKey !== undefined &&
      gathers(turnKey) &&
      (slot.status !== undefined
        ? slot.leaving === undefined
        : block !== null && (isPersonsWords(slot) || isTimedAnchor(slot)))
    if (!opens) {
      ;(block?.rows ?? result).push(slot)
      continue
    }
    close()
    if (slot.status !== undefined && slot.statusAbove && memberOf(slot)) {
      block = { turnKey, rows: [slot] }
    } else {
      result.push(slot)
      block = { turnKey, rows: [] }
    }
  }
  close()
  return { slots: result, gathered }
}

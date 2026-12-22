// One restart that cut a reply is one event: its stop row, the instruction Knotport sent in place of the
// person's prompt, and the notes on what came of it. Desktop and phone draw the event on its first row.

import type { AgentSessionKnotportStopCause } from '../../../agent-session/lifecycle/stopping/agent-session-knotport-stop'
import {
  AGENT_SESSION_RESTART_CONTINUATION_REQUESTED_PRESENTATION,
  agentSessionRestartContinuationResult,
  isAgentSessionRestartContinuationMessage,
  type AgentSessionRestartContinuationResult
} from '../../../agent-session/lifecycle/stopping/agent-session-restart-continuation'
import {
  isTextBlock,
  type NativeChatMessage,
  type NativeChatTextBlock
} from '../../native-chat-types'
import { nativeChatNoticeBlock } from '../notices/native-chat-notice'

export type NativeChatRestartResumeEvent = {
  /** Null when only the note is known, such as when the stop left no row. */
  cause: AgentSessionKnotportStopCause | null
  /** The cut turn, which Continue names. */
  turnItemId: string | null
  /** The newest note's result; null while nothing was noted. */
  result: AgentSessionRestartContinuationResult | null
  /** The newest note says a launch continued the chat on its own, not at a person's request. */
  automatic: boolean
  /** Knotport's instruction follows the stop. */
  instructed: boolean
  /** The agent said or did something after that instruction. */
  answered: boolean
  /** Nothing newer was asked, so what the chat is doing now is about this event. */
  latest: boolean
  /** When the newest of its rows was written. */
  at: number | null
}

export type NativeChatRestartResumeFold = {
  /** Events by the index of the row that draws them. */
  events: ReadonlyMap<number, NativeChatRestartResumeEvent>
  /** Rows an event stands for, which draw nothing of their own. */
  absorbed: ReadonlySet<number>
}

const NO_FOLD: NativeChatRestartResumeFold = { events: new Map(), absorbed: new Set() }

/** The event one row states by itself, or null when it is about no restart. */
export function nativeChatRestartResumeEventOf(
  block: NativeChatTextBlock,
  at: number | null = null
): NativeChatRestartResumeEvent | null {
  const stop = block.knotportStop
  const result = stop ? null : agentSessionRestartContinuationResult(block)
  if (!stop && result === null) {
    return null
  }
  return {
    cause: stop?.cause ?? null,
    turnItemId: stop?.turnItemId ?? null,
    result,
    automatic:
      result !== null &&
      block.presentation !== AGENT_SESSION_RESTART_CONTINUATION_REQUESTED_PRESENTATION,
    instructed: false,
    answered: false,
    latest: false,
    at
  }
}

function isInstruction(message: NativeChatMessage): boolean {
  const [block] = message.blocks
  return (
    message.blocks.length === 1 &&
    block !== undefined &&
    isTextBlock(block) &&
    isAgentSessionRestartContinuationMessage(block.text)
  )
}

/** `draws` leaves out rows the surface already hides, so an event never lands on one. */
export function foldNativeChatRestartResume(
  messages: readonly NativeChatMessage[],
  draws: (index: number) => boolean = () => true
): NativeChatRestartResumeFold {
  const events = new Map<number, NativeChatRestartResumeEvent>()
  const absorbed = new Set<number>()
  let open: { event: NativeChatRestartResumeEvent; instructions: number[] } | null = null
  let latest: NativeChatRestartResumeEvent | null = null
  // Only a continuation that worked, or that nothing says failed, stands in for the instruction.
  const close = (): void => {
    if (open && (open.event.result === null || open.event.result === 'continued')) {
      open.instructions.forEach((index) => absorbed.add(index))
    }
    open = null
  }
  for (const [index, message] of messages.entries()) {
    if (message.role === 'user') {
      if (open && message.from === undefined && isInstruction(message)) {
        open.event.instructed = true
        if (message.unsent !== true && draws(index)) {
          open.instructions.push(index)
        }
        continue
      }
      latest = null
      // The note on an instruction already sent can land after the person's next message.
      if (open && (!open.event.instructed || open.event.result !== null)) {
        close()
      }
      continue
    }
    if (message.role !== 'system') {
      if (open?.event.instructed && message.blocks.length > 0) {
        open.event.answered = true
      }
      continue
    }
    const block = draws(index) ? nativeChatNoticeBlock(message.blocks) : undefined
    const event = block ? nativeChatRestartResumeEventOf(block, message.timestamp) : null
    if (!event) {
      continue
    }
    if (open && event.cause === null) {
      open.event.result = event.result
      open.event.automatic = event.automatic
      open.event.at = event.at ?? open.event.at
      absorbed.add(index)
      continue
    }
    close()
    open = { event, instructions: [] }
    latest = event
    events.set(index, event)
  }
  close()
  if (latest) {
    latest.latest = true
  }
  return events.size > 0 ? { events, absorbed } : NO_FOLD
}

/** What the chat and its host are doing now, which only the latest event reads. */
export type NativeChatRestartResumeLive = {
  /** The host's resume run still has this chat queued or starting. */
  resuming: boolean
  working: boolean
  /** The cut whose Continue this client sent and has not heard back about. */
  askedTurnItemId: string | null
  /** The cut whose Continue this client sent and the host did not take. */
  failedTurnItemId: string | null
}

export type NativeChatRestartResumeState =
  | 'resuming'
  | 'resumed'
  | 'paused'
  | 'failed'
  /** Asked to continue, with no proof that it did. */
  | 'unconfirmed'

export function nativeChatRestartResumeState(
  event: NativeChatRestartResumeEvent,
  live: NativeChatRestartResumeLive | null | undefined
): NativeChatRestartResumeState {
  if (event.result === 'continued') {
    return 'resumed'
  }
  const names = (turnItemId: string | null | undefined): boolean =>
    turnItemId != null && turnItemId === event.turnItemId
  if (event.latest && (live?.resuming || names(live?.askedTurnItemId))) {
    return 'resuming'
  }
  if (event.result !== null) {
    return event.result === 'unconfirmed' ? 'unconfirmed' : 'failed'
  }
  if (event.answered) {
    return 'resumed'
  }
  if (event.latest && names(live?.failedTurnItemId)) {
    return 'failed'
  }
  return event.latest && event.instructed && live?.working ? 'resuming' : 'paused'
}

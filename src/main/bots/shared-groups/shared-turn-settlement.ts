// How a shared-conversation turn ends. Its completion event is the usual word; what the chat's records
// say of the sent message is the other, for a message refused, withdrawn or answered without an event.
import type { AgentJournalCursor } from '../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentJournalTurnLifecycle } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { readAgentJournalTurnOutcome } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentJournalTurnOutcome } from '../../../shared/agent-status/lifecycle/agent-turn-outcome'
import { BotTurnFailureError } from '../../../shared/bots/bot-turn-failure'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import type { ConversationChat } from '../../external-conversations/external-conversation-chat'
import { endedTurn } from '../../external-conversations/external-conversation-ended-turn'
import { observeStructuredSend } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import { peopleCompletion } from './people-turn-delivery'
import { SharedTurnFailureError } from './shared-turn-failure'

export type SharedTurnOutcome = { ok: true; replyText: string } | { ok: false; error: Error }

type SentMessage = { clientMessageId: string; fingerprint: string }

type Completion = {
  outcome: AgentJournalTurnOutcome
  turnId: string
  journalCursor?: AgentJournalCursor
  /** What the records prove about the turn, when no event named the message's part in it. */
  proven?: 'own' | 'shared'
}

export type SharedTurnSettlement = {
  completed: (completion: Completion) => void
  sentAs: (message: SentMessage) => void
  /** Settles the turn when the records show the message will never get, or already had, its answer. */
  checkSent: () => void
  /** Whether the message is known to have reached a turn. */
  started: () => boolean
}

/** The typed facts let failover read the failure; the sentence stays as it was. */
function failedTurn(
  failure: AgentSessionFailureFact | undefined,
  toolsRan: boolean
): BotTurnFailureError {
  return new BotTurnFailureError({
    ...(failure?.kind ? { kind: failure.kind } : {}),
    ...(failure?.detail?.text ? { detail: failure.detail.text } : {}),
    ...(failure?.retry?.status !== undefined ? { status: failure.retry.status } : {}),
    ...(failure?.usageLimit?.resetsAt !== undefined
      ? { resetsAt: failure.usageLimit.resetsAt }
      : {}),
    toolsRan
  })
}

export function createSharedTurnSettlement(args: {
  chat: ConversationChat
  sessionId: string
  operationId: string
  /** Set for a turn that answers one message, which must be told apart from the turns around it. */
  triggered: boolean
  finish: (outcome: SharedTurnOutcome) => void
  beforeReply: () => void
}): SharedTurnSettlement {
  const { chat, sessionId, operationId, finish } = args
  let sent: SentMessage | null = null
  let checking = false
  let started = false
  let sighting: string | null = null

  // The records are read piece by piece and the turn's own event usually follows them, so an end
  // they show must still stand at the next look.
  const stands = (seen: string): boolean => {
    const before = sighting
    sighting = seen
    return before === seen
  }

  const settleCompletion = async (completion: Completion): Promise<void> => {
    const { outcome, turnId, journalCursor, proven } = completion
    const ended = await endedTurn(chat, sessionId, turnId, journalCursor)
    if (ended.turnItemId) {
      const disposition = await peopleCompletion(
        chat,
        sessionId,
        ended.turnItemId,
        operationId,
        journalCursor?.epoch
      )
      if (disposition === 'quiet' || (disposition === 'unrelated' && proven === 'shared')) {
        finish({ ok: true, replyText: '' })
        return
      }
      if (disposition === 'unrelated' && !proven) {
        checkSent()
        return
      }
    } else if (args.triggered && !proven) {
      checkSent()
      return
    }
    args.beforeReply()
    const replyText = (
      ended.turnBotProse ??
      ended.turnProse ??
      ended.lastAssistantMessage ??
      ''
    ).trim()
    finish(
      outcome === 'failure' && !replyText
        ? { ok: false, error: failedTurn(ended.failure, ended.turnToolsRan === true) }
        : { ok: true, replyText }
    )
  }

  const completed = (completion: Completion): void => {
    void settleCompletion(completion).catch((error: unknown) =>
      finish({ ok: false, error: error instanceof Error ? error : new Error(String(error)) })
    )
  }

  const settleEnded = (
    kind: 'own' | 'shared',
    turn: { itemId: string; turn: AgentJournalTurnLifecycle },
    cursor: AgentJournalCursor
  ): void => {
    if (!stands(`ended:${turn.itemId}`)) {
      return
    }
    completed({
      outcome: readAgentJournalTurnOutcome(turn.turn) ?? 'failure',
      turnId: turn.turn.turnId,
      journalCursor: cursor,
      proven: kind
    })
  }

  const readSent = async (message: SentMessage): Promise<void> => {
    const { card, journal, asking } = await observeStructuredSend(
      chat,
      { sessionId, clientMessageId: message.clientMessageId },
      { withoutToolOutput: true }
    )
    const placed = structuredAgentSessionSendTurn(journal, message)
    const lost = (): void => {
      if (stands('lost')) {
        finish({ ok: false, error: new SharedTurnFailureError('message_not_taken') })
      }
    }
    switch (placed.kind) {
      case 'pending':
        return
      case 'unsent':
        if (!card) {
          lost()
        }
        return
      case 'edited':
      case 'none':
        lost()
        return
      case 'refused':
        finish({
          ok: false,
          error: placed.rejection
            ? new BotTurnFailureError({ kind: placed.rejection.kind })
            : new SharedTurnFailureError('provider_start_failed', { kind: 'startFailed' })
        })
        return
      case 'turn':
      case 'shared': {
        started = true
        if (!placed.turn && placed.kind === 'shared') {
          lost()
          return
        }
        const turn = placed.kind === 'turn' ? placed : placed.turn
        if (turn && turn.turn.state !== 'running' && (await asking(turn.itemId)) === null) {
          settleEnded(placed.kind === 'turn' ? 'own' : 'shared', turn, journal.cursor)
        }
      }
    }
  }

  function checkSent(): void {
    if (!sent || checking) {
      return
    }
    checking = true
    // Unread records settle nothing; the watchdog still bounds the turn.
    void readSent(sent)
      .catch(() => undefined)
      .finally(() => {
        checking = false
      })
  }

  return {
    completed,
    sentAs: (message) => {
      sent = message
      checkSent()
    },
    checkSent,
    started: () => started
  }
}

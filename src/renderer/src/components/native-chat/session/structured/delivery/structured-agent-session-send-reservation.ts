import type { AgentJournalCursor } from '../../../../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentJournalSubmission } from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionFirstMessage } from '../../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { agentSessionWriteNotDoneParts } from '../../../../../../../shared/agent-session/failures/agent-session-refusal-notice'
import type { AgentSessionWriteFailure } from '../../../../../../../shared/agent-session/failures/agent-session-write-failure'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { agentSessionWriteNoticeText } from '../../../messages/notices/agent-session-write-notice-text'
import { dispatchStructuredAgentSessionSend } from './structured-agent-session-send-dispatch'
import {
  takeStructuredAgentSessionSendSlot,
  structuredSendContent,
  type StructuredSendContent,
  type StructuredAgentSessionSendInput
} from './structured-agent-session-send-slot'
import {
  findStructuredAgentSessionPendingSend,
  publishStructuredAgentSessionSends,
  updateStructuredAgentSessionPendingSend,
  type StructuredAgentSessionPendingSend
} from './structured-agent-session-pending-sends'
import {
  beginSend,
  finish,
  handBack,
  handBackRefused,
  retainUnconfirmed,
  runtimes,
  settleRecorded,
  STRUCTURED_AGENT_SESSION_SEND_BUDGET_MS,
  type StructuredAgentSessionSendOutcome,
  type StructuredAgentSessionSent
} from './structured-agent-session-send-runtime'
export const reservations = new Map<string, { stop: () => void; drop: () => void }>()

export type StructuredAgentSessionReservedSend = {
  clientMessageId: string
  fail: (notice: string) => void
  outcome: Promise<StructuredAgentSessionSendOutcome>
  /** Older creates wait for acquisition; their send budget still begins at send. */
  legacy: () => void
  active: () => boolean
  prepare: (input: StructuredSendContent) => boolean
  /** Sends it once the chat exists; null when the reservation was released or dropped meanwhile. */
  send: (target: RuntimeClientTarget) => StructuredAgentSessionSent | null
  /** The same message, owned by create instead of a later send request. */
  create: (target: RuntimeClientTarget) => StructuredAgentSessionCreateSend | null
  release: () => void
}

export type StructuredAgentSessionCreateSend = StructuredAgentSessionSent & {
  message: StructuredAgentSessionFirstMessage
  issue: () => boolean
  settle: (
    result:
      | { kind: 'recorded'; submission: AgentJournalSubmission; cursor?: AgentJournalCursor }
      | { kind: 'refused'; failure?: AgentSessionWriteFailure }
      | { kind: 'unconfirmed' }
  ) => void
}

/** Reserve the launch prompt at click time so later typing cannot overtake it before chat creation. */
export function reserveStructuredAgentSessionSend(
  input: StructuredAgentSessionSendInput
): StructuredAgentSessionReservedSend | null {
  const slot = takeStructuredAgentSessionSendSlot(input)
  if (!slot) {
    return null
  }
  const { entry, context } = slot
  // Once sent, the entry is the send's: what it keeps after settling is not the reservation's.
  let sent = false
  let settleReservation = (_outcome: StructuredAgentSessionSendOutcome): void => {}
  const outcome = new Promise<StructuredAgentSessionSendOutcome>((resolve) => {
    settleReservation = (outcome) => {
      reservations.delete(entry.clientMessageId)
      resolve(outcome)
    }
  })
  context?.submitted(outcome)
  const held = (): StructuredAgentSessionPendingSend | undefined =>
    sent ? undefined : findStructuredAgentSessionPendingSend(entry.sessionId, entry.clientMessageId)
  const returnPreparation = (current: StructuredAgentSessionPendingSend, notice?: string) => {
    if (input.restorePreparation) {
      try {
        input.restorePreparation()
      } finally {
        finish(current, 'returned')
      }
    } else {
      handBack(current, null)
    }
    if (notice) {
      publishStructuredAgentSessionSends(entry.sessionId, { notice })
    }
    settleReservation('returned')
  }
  const deadline = setTimeout(() => {
    const current = held()
    if (current) {
      if (input.restorePreparation) {
        returnPreparation(
          current,
          agentSessionWriteNoticeText([
            'unreachable',
            ...agentSessionWriteNotDoneParts('composer-send')
          ])
        )
      } else {
        handBack(current, ['unreachable', ...agentSessionWriteNotDoneParts('composer-send')])
        settleReservation('returned')
      }
    }
  }, STRUCTURED_AGENT_SESSION_SEND_BUDGET_MS)
  const release = (): void => {
    clearTimeout(deadline)
    if (held()) {
      updateStructuredAgentSessionPendingSend(entry.sessionId, entry.clientMessageId, null)
      settleReservation('dropped')
    }
  }
  reservations.set(entry.clientMessageId, {
    stop: () => {
      const current = held()
      if (current) {
        clearTimeout(deadline)
        returnPreparation(current)
      }
    },
    drop: release
  })
  return {
    clientMessageId: entry.clientMessageId,
    fail: (notice) => {
      const current = held()
      if (current) {
        clearTimeout(deadline)
        returnPreparation(current, notice)
      }
    },
    outcome,
    active: () => held() !== undefined,
    legacy: () => clearTimeout(deadline),
    prepare: (input) => {
      const current = held()
      if (!current) {
        return false
      }
      updateStructuredAgentSessionPendingSend(current.sessionId, current.clientMessageId, {
        body: structuredSendContent(input, current.body),
        previewUris: (input.attachments ?? []).map((image) => image.previewUri)
      })
      return true
    },
    send: (target) => {
      const current = held()
      sent = true
      reservations.delete(entry.clientMessageId)
      clearTimeout(deadline)
      const sending = current ? dispatchStructuredAgentSessionSend(current, target) : null
      if (sending) {
        void sending.outcome.then(settleReservation)
      }
      return sending
    },
    create: (target) => {
      const current = held()
      if (!current) {
        return null
      }
      sent = true
      reservations.delete(entry.clientMessageId)
      clearTimeout(deadline)
      const remaining = STRUCTURED_AGENT_SESSION_SEND_BUDGET_MS - (Date.now() - current.queuedAt)
      if (remaining <= 0) {
        handBack(current, ['unreachable', ...agentSessionWriteNotDoneParts('composer-send')])
        settleReservation('returned')
        return null
      }
      const sending = beginSend(current, target, remaining)
      const activity = runtimes.get(current.clientMessageId)?.activity
      void sending.outcome.then(settleReservation)
      return {
        ...sending,
        message: { clientMessageId: current.clientMessageId, body: current.body },
        issue: () => {
          if (!runtimes.has(current.clientMessageId)) {
            return false
          }
          activity?.issue()
          updateStructuredAgentSessionPendingSend(current.sessionId, current.clientMessageId, {
            issued: true
          })
          return true
        },
        settle: (result) => {
          activity?.settle(false)
          const pending = findStructuredAgentSessionPendingSend(
            current.sessionId,
            current.clientMessageId
          )
          if (!pending || pending.phase === 'recorded') {
            return
          }
          if (result.kind === 'recorded') {
            settleRecorded(pending, result.submission, 'reply', result.cursor)
          } else if (result.kind === 'unconfirmed') {
            retainUnconfirmed(pending)
          } else if (result.failure) {
            handBackRefused(pending, result.failure)
          } else {
            handBack(pending, agentSessionWriteNotDoneParts('composer-send'))
          }
        }
      }
    },
    release
  }
}

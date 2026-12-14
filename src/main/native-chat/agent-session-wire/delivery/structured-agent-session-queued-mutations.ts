import { contextStructuredAgentSessionCurrentWork } from '../observations/structured-agent-session-current-work'
import { isSystemMailWithdrawalCaller } from '../../agent-session-journal/writing/mail-withdrawal-receipts'
import type {
  AgentSessionMutationEnvelope,
  AgentSessionMutationResult,
  AgentSessionSendResult
} from '../../../../shared/agent-session/agent-session-wire'
import type {
  AgentSessionQueuedMessageDeleteResult,
  AgentSessionQueuedMessagesResumeResult
} from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import {
  QueuedMessageNotConsumableError,
  QueuedMessageNotOwedError
} from '../../agent-session-journal/queued-messages/queued-message-consume-error'
import {
  journalRowReceiptResult,
  type MutationPlan
} from '../operations/structured-agent-session-mutation-plans'
import {
  canRefreshOrdinaryOwnerQueueCard,
  forgetOrdinaryOwnerQueueCard,
  ordinaryOwnerQueueBody,
  rememberOrdinaryOwnerQueueCard,
  type QueuedOwnerIntent
} from './structured-agent-session-owner-queue'
import { structuredQueueHold } from './structured-agent-session-queued-gate'
import * as queuedPick from './structured-agent-session-queued-send-pick'
import { refuse } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import { admitQueuedMessage } from './structured-agent-session-queued-mail'
import { resumeStructuredQueue } from './structured-agent-session-queued-pause'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionCaller } from '../host/structured-agent-session-host-types'
import { structuredAgentSessionSendBlock } from '../operations/structured-agent-session-send-preparation'
import type { TurnOutcome } from '../operations/structured-agent-session-turns'
import {
  invalid,
  queuedReceipt,
  submissionFor,
  submissionRowReceipt,
  mutateQueued
} from './queued-message-receipts'
export { mutateQueued } from './queued-message-receipts'

/** Override FIFO/hold/working policy only, never send/prompt safety gates; link via queuedMessageId. */
export function sendQueuedStructuredAgentMessage(
  context: StructuredAgentSessionMutationContext,
  caller: StructuredAgentSessionCaller,
  params: {
    envelope: AgentSessionMutationEnvelope
    messageId: string
    ordinaryOwnerSendNow?: QueuedOwnerIntent
  }
): Promise<AgentSessionMutationResult<AgentSessionSendResult>> {
  const { messageId } = params
  const operationId = params.envelope.clientOperationId
  const plan: MutationPlan<AgentSessionSendResult> = {
    method: 'agentSession.queuedMessageSend',
    fields: { messageId },
    conversationWrite: true,
    commandReceipt: {
      result: (row) => journalRowReceiptResult(row, 'submission'),
      binding: { at: 'last', kinds: ['submission'], answer: 'journal-row' },
      unwritten: (value, ctx) =>
        'queued' in value
          ? { kind: 'queued-draft', messageId }
          : submissionRowReceipt(ctx, value.submission)
    },
    run: async (ctx): Promise<TurnOutcome<AgentSessionSendResult>> => {
      // Send-now overrides working/FIFO/stored holds, preserving stronger gates.
      const record = context.deps.store.getRecord(ctx.sessionId)
      const work = await contextStructuredAgentSessionCurrentWork(ctx)
      const hold = structuredQueueHold({ record, work })
      if (hold === 'blocked') {
        return structuredAgentSessionSendBlock(record) ?? invalid('This conversation cannot send.')
      }
      if (hold === 'prompt') {
        return invalid('Answer the pending request before sending this message.')
      }
      const row = await Promise.resolve(ctx.journal.queuedMessages.get(messageId))
      if (!row) {
        return invalid('No queued message by that id.')
      }
      if (row.state === 'withdrawn') {
        return invalid('This queued message was withdrawn.')
      }
      if (row.state === 'dispatched') {
        const submission =
          row.consumedAs === null ? undefined : await submissionFor(ctx, row.consumedAs)
        return submission
          ? { ok: true, value: { clientMessageId: submission.clientMessageId, submission } }
          : invalid('This queued message was already sent.')
      }
      if (
        params.ordinaryOwnerSendNow &&
        row.state === 'waiting' &&
        ordinaryOwnerQueueBody(row, params.ordinaryOwnerSendNow.pairedOwner) &&
        (await canRefreshOrdinaryOwnerQueueCard(ctx.sessionId, ctx.journal.cursor().epoch, row))
      ) {
        // This desktop Send authorizes the selected untouched body even if an earlier host exited.
        await rememberOrdinaryOwnerQueueCard(
          ctx.sessionId,
          messageId,
          ctx.journal.cursor().epoch,
          row.fingerprint,
          params.ordinaryOwnerSendNow,
          row.targetSelection,
          row.body.queuedPermissionCeiling
        )
      } else {
        forgetOrdinaryOwnerQueueCard(ctx.sessionId, messageId)
      }
      // Commands cannot steer; enforce idle-only Send even for older clients.
      if (row.body.command && work.working()) {
        return invalid("A command can't be sent while the agent is working.")
      }
      const picksOtherAgent = queuedPick.queuedCardPicksOtherAgent(context, record, row)
      const pickRefusal = picksOtherAgent
        ? queuedPick.queuedSendPickRefusal(caller, record, row, work)
        : null
      if (pickRefusal) {
        return invalid(pickRefusal)
      }
      if (
        await queuedPick.queuedSendWaits(context, ctx.sessionId, record, work, row, picksOtherAgent)
      ) {
        const card =
          (await ctx.journal.queuedMessages.steerWhenReady(messageId, picksOtherAgent)) ?? row
        return { ok: true, value: { clientMessageId: operationId, queued: queuedReceipt(card) } }
      }
      const submissionId = operationId
      const unstaged = picksOtherAgent
        ? await queuedPick.stageQueuedSendPick(context, ctx.sessionId, row, submissionId)
        : null
      if (unstaged) {
        return invalid(unstaged)
      }
      try {
        const owed = admitQueuedMessage(context.deps, ctx.sessionId, messageId, row.body)
        const effectiveOptions = queuedPick.queuedSendOptions(context, record, row, picksOtherAgent)
        await ctx.journal.appendSubmission(
          {
            clientMessageId: submissionId,
            origin: 'client',
            payloadFingerprint: row.fingerprint,
            body: row.body,
            ...(effectiveOptions ? { options: effectiveOptions } : {}),
            fence: ctx.fence,
            handoverRecorded: true
          },
          { messageId, expect: row.state, ...(owed && { owed }) },
          ctx.operationReceipt
        )
      } catch (error) {
        if (picksOtherAgent) {
          await queuedPick.unstageQueuedSendPick(context, ctx.sessionId, submissionId)
        }
        if (error instanceof QueuedMessageNotConsumableError) {
          return invalid('The queued message changed underneath this Send; try again.')
        }
        // Typed reasons, so desktop and phone say what happened: one notice, never this prose.
        if (error instanceof QueuedMessageNotOwedError) {
          if (error.owed === 'unavailable') {
            return {
              ok: false,
              // Not only after a restart, so never the restart's words: refused before admission, so
              // the same Send can be pressed again once the mailbox answers.
              refusal: refuse(
                'execution_owner_reconciling',
                { reason: 'mailOwnerUnconfirmed' },
                "Knotport can't confirm this queued mail is still owed to this chat."
              )
            }
          }
          await ctx.journal.queuedMessages.withdraw([messageId], undefined, true)
          return {
            ok: false,
            refusal: refuse(
              'agent_session_operation_invalid',
              { reason: 'continuationSuperseded' },
              'This message no longer applies to this chat, so it was removed.'
            )
          }
        }
        throw error
      }
      const submission = await ctx.journal.reads.submission(submissionId)
      if (!submission) {
        throw new Error('agent_session_submission_lost')
      }
      return { ok: true, value: { clientMessageId: submissionId, submission } }
    },
    // Replay the receipt’s original handoff, never the card’s newer handoff.
    replay: async (ctx, _outcome, receipt) => {
      if (receipt?.kind === 'queued-draft') {
        const card = await Promise.resolve(ctx.journal.queuedMessages.get(messageId))
        const handedOff = card?.consumedAs
          ? await ctx.journal.reads.submission(card.consumedAs)
          : undefined
        if (handedOff) {
          return { clientMessageId: handedOff.clientMessageId, submission: handedOff }
        }
        return card ? { clientMessageId: operationId, queued: queuedReceipt(card) } : null
      }
      const submission =
        receipt?.kind === 'journal-row' && receipt.epoch === ctx.journal.cursor().epoch
          ? (await ctx.journal.reads.input({ kind: 'submission-at', sequence: receipt.sequence }))
              .submission
          : undefined
      return submission?.queuedMessageId === messageId
        ? { clientMessageId: submission.clientMessageId, submission }
        : null
    }
  }
  return mutateQueued(context, caller, params.envelope, plan)
}

/** Discard with no text in the reply; published removal is the client’s outcome. */
export function deleteQueuedStructuredAgentMessage(
  context: StructuredAgentSessionMutationContext,
  caller: StructuredAgentSessionCaller,
  params: { envelope: AgentSessionMutationEnvelope; messageId: string }
): Promise<AgentSessionMutationResult<AgentSessionQueuedMessageDeleteResult>> {
  const { messageId } = params
  const plan: MutationPlan<AgentSessionQueuedMessageDeleteResult> = {
    method: 'agentSession.queuedMessageDelete',
    fields: { messageId },
    conversationWrite: true,
    commandReceipt: {
      result: () => ({ kind: 'queued-draft', messageId }),
      binding: { at: 'last', answer: { kind: 'queued-draft', messageId } },
      unwritten: (value) =>
        value.deleted
          ? null
          : {
              kind: 'no-op',
              outcome: { kind: 'queue-delete', messageId, disposition: value.disposition }
            }
    },
    run: async (ctx): Promise<TurnOutcome<AgentSessionQueuedMessageDeleteResult>> => {
      const row = await Promise.resolve(ctx.journal.queuedMessages.get(messageId))
      if (!row) {
        return { ok: true, value: { deleted: false, messageId, disposition: 'missing' } }
      }
      if (row.state === 'dispatched') {
        return { ok: true, value: { deleted: false, messageId, disposition: 'dispatched' } }
      }
      if (row.state === 'withdrawn') {
        return { ok: true, value: { deleted: false, messageId, disposition: 'withdrawn' } }
      }
      // Withdrawal commits wake delivery; removing a returned head can unblock later cards.
      const withdrawn = await ctx.journal.queuedMessages.withdraw(
        [messageId],
        ctx.operationReceipt,
        isSystemMailWithdrawalCaller(caller.callerKey, params.envelope.sessionId)
      )
      return withdrawn.length > 0
        ? { ok: true, value: { deleted: true, messageId } }
        : { ok: true, value: { deleted: false, messageId, disposition: 'withdrawn' } }
    },
    // Receipt survives tombstone pruning.
    replay: (_ctx, _outcome, receipt) => {
      if (receipt?.kind === 'no-op' && receipt.outcome.kind === 'queue-delete') {
        return { deleted: false, messageId, disposition: receipt.outcome.disposition }
      }
      return receipt?.kind === 'queued-draft' ? { deleted: true, messageId } : null
    }
  }
  return mutateQueued(context, caller, params.envelope, plan)
}

/** Lift queue pauses, preserving per-card holds for explicit Send; no-op when unpaused. */
export function resumeStructuredAgentQueue(
  context: StructuredAgentSessionMutationContext,
  caller: StructuredAgentSessionCaller,
  params: { envelope: AgentSessionMutationEnvelope }
): Promise<AgentSessionMutationResult<AgentSessionQueuedMessagesResumeResult>> {
  const plan: MutationPlan<AgentSessionQueuedMessagesResumeResult> = {
    method: 'agentSession.queuedMessagesResume',
    fields: {},
    conversationWrite: true,
    commandReceipt: {
      result: (row) => journalRowReceiptResult(row, 'tombstone'),
      binding: { at: 'last', kinds: ['tombstone'], answer: 'journal-row' },
      unwritten: () => ({ kind: 'no-op', outcome: { kind: 'queue-resume', resumed: false } })
    },
    run: async (ctx) => ({
      ok: true,
      value: {
        resumed: await resumeStructuredQueue(ctx.journal, ctx.fence, ctx.operationReceipt)
      }
    }),
    // Replay must not lift a newer pause.
    replay: () => ({ resumed: false })
  }
  return mutateQueued(context, caller, params.envelope, plan)
}

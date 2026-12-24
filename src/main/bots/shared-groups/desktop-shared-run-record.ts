// The one place the runner's news of its runs is written down: the run the chat shows and this computer's
// lasting record of it are told the same thing together, so neither can say a run is alive that the other
// knows has ended.
import {
  agentRunPhaseOf,
  type AgentRunEvidence,
  type AgentRunPhase
} from '../../../shared/conversations/agent-run-lifecycle'
import {
  BOT_REPLY_PUBLISH_FAILED,
  type AgentRunSnapshot,
  type AgentRunState,
  type ClaimedAgentRunSnapshot
} from '../../../shared/conversations/agent-run-wire'
import type { ParsedChatSyncEvent } from '../../../shared/conversations/chat-sync-event-wire'
import type { ChatService } from '../../people/chat/chat-service'
import type {
  SharedBotRunKind,
  SharedBotRunNews,
  SharedRunLedger
} from '../../runtime/orchestration/db/shared-bot-runs/shared-bot-run-store'
import type { RunEndedElsewhere } from './shared-group-bot-runner-types'
import { isUcpTriggerKind } from './non-owner-tool-policy'

function kindOf({ frozen_identity: identity }: ClaimedAgentRunSnapshot): SharedBotRunKind {
  if (identity.discussion || identity.discussion_report) {
    return 'discussion'
  }
  return isUcpTriggerKind(identity.trigger_kind) ? 'commerce' : 'turn'
}

export class DesktopSharedRunRecord {
  constructor(
    private readonly deps: {
      chat: Pick<ChatService, 'agentRuns'>
      ledger: () => SharedRunLedger | null
      isCurrent: () => boolean
      onError: (error: unknown) => void
    }
  ) {}

  /** The record is a help, never a condition: a run goes on when it cannot be written. */
  private write(work: (ledger: SharedRunLedger) => void): void {
    try {
      const ledger = this.deps.ledger()
      if (ledger) {
        work(ledger)
      }
    } catch (error) {
      this.deps.onError(error)
    }
  }

  private move(
    runId: string,
    phase: AgentRunPhase,
    evidence: AgentRunEvidence,
    news?: SharedBotRunNews
  ): void {
    this.write((ledger) => ledger.moveSharedBotRun(runId, phase, evidence, news))
  }

  claimed(run: ClaimedAgentRunSnapshot): void {
    if (!this.deps.isCurrent()) {
      return
    }
    this.deps.chat.agentRuns.upsertLocalActiveRun?.(run)
    this.write((ledger) =>
      ledger.claimSharedBotRun({
        runId: run.run_id,
        conversationId: run.conversation_id,
        botId: run.bot_id,
        ownerAccountId: run.owner_account_id,
        requesterAccountId: run.requester_account_id,
        triggerMessageId: run.trigger_message_id,
        triggerSequence: run.frozen_identity.trigger_message_sequence,
        kind: kindOf(run),
        delegationId: run.delegation_id,
        parentRunId: run.origin_chain?.parent_run_id ?? null,
        version: run.version
      })
    )
  }

  renewed(
    asked: { runId: string; state?: 'working' | 'claimed'; stepLabel?: string | null },
    answer: ClaimedAgentRunSnapshot | undefined
  ): void {
    if (!this.deps.isCurrent()) {
      return
    }
    if (answer?.conversation_id && answer.run_id && answer.bot_id) {
      this.deps.chat.agentRuns.upsertLocalActiveRun?.(answer, 'progress')
    } else {
      this.deps.chat.agentRuns.updateLocalActiveRun?.(asked.runId, {
        state: asked.state ?? 'working',
        ...(asked.stepLabel !== undefined ? { stepLabel: asked.stepLabel } : {})
      })
    }
    const state: AgentRunState = answer?.state ?? asked.state ?? 'working'
    this.move(
      asked.runId,
      agentRunPhaseOf(state, answer?.current_step_label ?? asked.stepLabel),
      'progress',
      { version: answer?.version }
    )
  }

  ended(run: AgentRunSnapshot): void {
    if (this.deps.isCurrent()) {
      this.deps.chat.agentRuns.recordLocalRunEnded?.(run)
      this.move(run.run_id, agentRunPhaseOf(run.state), 'ended', {
        failureCode: run.failure_code,
        cancelCode: run.cancel_code,
        version: run.version
      })
    }
  }

  replied(runId: string | undefined, sequence: number | undefined): void {
    if (runId && this.deps.isCurrent()) {
      this.move(runId, 'completed', 'ended', { replySequence: sequence ?? null })
    }
  }

  /** The server ended the run, or its lease lapsed and it waits to be claimed again. */
  endedElsewhere(runId: string, end: RunEndedElsewhere): void {
    if (end.leaseLost) {
      this.move(runId, 'awaiting_host', 'progress')
    } else {
      this.move(runId, end.failureCode ? 'failed' : 'canceled', 'ended', {
        failureCode: end.failureCode
      })
    }
  }

  replyPublishFailed(run: ClaimedAgentRunSnapshot): void {
    this.ended({
      ...run,
      state: 'failed',
      reply_message_id: null,
      failure_code: BOT_REPLY_PUBLISH_FAILED,
      completed_at: new Date().toISOString(),
      offline_notified_at: null
    })
  }

  /** The server's news of any run; one this computer never took on is not on record and stays off it.
   *  The chat's own view has already heard it. */
  heard(event: ParsedChatSyncEvent): void {
    if (event.kind === 'agent_run.completed') {
      const { run_id: runId, outcome, failure_code: failureCode, version } = event.completed
      this.move(runId, outcome, 'ended', { failureCode, version })
    } else if (event.kind === 'agent_run.canceled') {
      const { run_id: runId, cancel_code: cancelCode, version } = event.canceled
      this.move(runId, 'canceled', 'ended', { cancelCode, version })
    } else if (event.kind === 'agent_run.offline') {
      this.move(event.offline.run_id, 'awaiting_host', 'progress', {
        version: event.offline.version
      })
    }
  }
}

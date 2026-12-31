import type { AgentSessionQueuedMessageWaitReason } from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import {
  botTurnOptionsDiffer,
  type JournalBotTurn
} from '../../agent-session-journal/journal-bot-turn-binding'
import type { StructuredQueueSteeringInput } from './structured-agent-session-queue-steering'
import {
  queuedMessageWait,
  queuedMessageWaitPasses,
  queuedSendBlock,
  type QueuedMessageWait
} from './structured-agent-session-queued-send-decision'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { botTurnCommand } from '../../../../shared/bots/bot-turn-intent'
import {
  botFailoverReservation,
  botFailurePending
} from '../../../providers/failover/bot-failover-reservation'
import type { StructuredAgentSessionAdapter } from '../providers/structured-agent-session-adapter'
import { restoreJournalSqlFailure } from '../../agent-session-journal/journal-sql-failure'
import type { AgentSessionRecordStore } from '../../../runtime/agent-session/records/agent-session-record-store'
import type { SqlAgentSessionJournal as AgentSessionJournal } from '../../agent-session-journal/journal-sql-store'
import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'
import {
  canSteerStructuredQueuedMessage,
  type StructuredQueueGateInput
} from './structured-agent-session-queued-gate'
import type { StructuredAgentSessionCurrentWorkHost } from '../observations/structured-agent-session-host-current-work'
import { captureHostStructuredAgentSessionWork } from '../observations/structured-agent-session-read-work'
import { StructuredAgentSessionObservedWork } from '../observations/structured-agent-session-observed-work'
import { readJournalSqlWorkAnswerOnce } from '../../agent-session-journal/journal-sql-work-answer'

/** Null: live authority no longer matches the work the gate was asked to read at. */
export type QueueSendGate = (
  journal: AgentSessionJournal,
  cards: readonly QueuedMessageRow[]
) => Promise<
  | (StructuredQueueGateInput & {
      state: ReturnType<StructuredAgentSessionObservedWork['queueState']>
      selected: QueuedMessageRow | null
      steering?: ReadonlySet<string>
      blockedActions?: ReadonlyMap<string, QueuedMessageWait>
    })
  | null
>

/** A bot's queued message is asked about as the owner's Send would bind it to their running turn. */
function manualSendBlock(
  input: StructuredQueueSteeringInput,
  card: QueuedMessageRow,
  botTurn: JournalBotTurn | undefined
): AgentSessionQueuedMessageWaitReason | null {
  const { record } = input
  const picksOtherAgent = Boolean(
    record &&
    card.targetSelection &&
    card.targetSelection.agent !== record.provider &&
    isAgentSessionProviderSwitchReleased()
  )
  const joins = botTurn?.ownerBotId === card.ownerBotId ? botTurn : undefined
  return (
    queuedSendBlock(input, card, picksOtherAgent, joins?.turnItemId) ??
    (joins && botTurnOptionsDiffer(card, joins.openingOptions) ? 'options' : null)
  )
}

export function structuredQueueSendGate(
  host: StructuredAgentSessionCurrentWorkHost & {
    store: Pick<AgentSessionRecordStore, 'getRecord'>
    adapter: StructuredAgentSessionAdapter
  },
  sessionId: string,
  now: () => number,
  resolved?: StructuredAgentSessionObservedWork
): QueueSendGate {
  return async (journal, cards) => {
    // One attempt, at the resolved frame's own authority when there is one.
    const answer = await readJournalSqlWorkAnswerOnce(
      journal,
      () => captureHostStructuredAgentSessionWork(host, sessionId, journal),
      {
        kind: 'input',
        resolved: resolved?.readSource,
        allowSteer: false,
        now: now(),
        facts: journal.queuedMessages.facts(journal.queuedMessages.answerMail(cards))
      },
      resolved?.readSource?.authority
    )
    if (!answer) {
      return null
    }
    const work = new StructuredAgentSessionObservedWork(journal, answer.state, journal.cursor())
    if ('failure' in answer.queue) {
      throw restoreJournalSqlFailure(answer.queue.failure)
    }
    const record = host.store.getRecord(sessionId)
    const child = host.sessions.get(sessionId)?.child
    const steering = new Set<string>()
    const blockedActions = new Map<string, QueuedMessageWait>()
    const botTurn = isBotGroupMemberSession(sessionId) ? undefined : answer.botTurn
    const state = work.queueState()
    const moving = botFailoverReservation(sessionId)
    const opening = [...state.owedSendingSubmissions, ...state.owedEnteredSubmissions]
    const steer = { record, work, child, stopping: !!child?.close, adapter: host.adapter }
    const blocked = work.hasActionablePrompt()
      ? 'prompt'
      : journal.queuedMessages.editLeases.hasActiveLease()
        ? 'editing'
        : null
    for (const card of cards) {
      const block = blocked ?? manualSendBlock(steer, card, botTurn)
      if (
        block &&
        (block === 'editing' ||
          work.working() ||
          work.hasActionablePrompt() ||
          child?.close ||
          record?.pendingProviderSwitch)
      ) {
        blockedActions.set(card.messageId, queuedMessageWait(card, block))
      }
      if (
        !card.ownerBotId ||
        !card.steerIntoTurnItemId ||
        card.state !== 'waiting' ||
        card.holdReason ||
        card.deliveryMode !== 'steer' ||
        card.targetSelection ||
        botTurnCommand(card.body) ||
        blocked ||
        // Held for more than a moment, it stays a card that says why, never one on its way.
        (block && !queuedMessageWaitPasses(card, block))
      ) {
        continue
      }
      // Startup is presentation only. Actual delivery still requires a positive live inject check.
      const starting =
        !work.activeTurn() &&
        !record?.pendingProviderSwitch &&
        (record?.provider === 'claude' || record?.provider === 'codex') &&
        opening.some(
          (send) =>
            send.ownerBotId === card.ownerBotId &&
            agentJournalSubmissionKey(send.clientMessageId) === card.steerIntoTurnItemId
        )
      const switching =
        moving?.ownerBotId === card.ownerBotId && moving.failedTurn === card.steerIntoTurnItemId
      if (
        canSteerStructuredQueuedMessage(steer, card) ||
        starting ||
        switching ||
        botFailurePending(sessionId, card.steerIntoTurnItemId)
      ) {
        steering.add(card.messageId)
      }
    }
    return {
      record,
      steering,
      blockedActions,
      authority: captureHostStructuredAgentSessionWork(host, sessionId, journal),
      work,
      state: work.queueState(),
      selected: answer.queue.card
    }
  }
}

import { describe, expect, it } from 'vitest'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type EndedAgentRunView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  createEmptyReconciledAgentRunsState,
  reconcileAgentRunsState,
  type ReconcilableAgentRun
} from './use-reconciled-agent-runs'

const CONV_A = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const CONV_B = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334488')
const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const BOT_A = BotIdSchema.parse('bot_alpha')
const TRIGGER_1 = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0001')
const REPLY_1 = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0099')

function makeMessage(idSuffix: string, overrides: Partial<MessageView> = {}): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-4466554400${idSuffix}`),
    serverId: ServerMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdde0${idSuffix}`),
    conversationId: CONV_A,
    serverSeq: 1,
    senderId: ME,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'hello',
    createdAt: '2026-12-08T18:00:00.000Z',
    state: 'read',
    failureReason: null,
    ...overrides
  }
}

function makeRun(overrides: Partial<ReconcilableAgentRun> = {}): ReconcilableAgentRun {
  return {
    runId: 'run-1',
    botId: BOT_A,
    ownerAccountId: ME,
    state: 'working',
    startedAt: 1_000,
    stepLabel: 'Working',
    triggerMessageId: TRIGGER_1,
    ...overrides
  }
}

describe('reconcileAgentRunsState', () => {
  it('holds a completed run until its real Bot reply lands, then swaps atomically with zero gap', () => {
    const userMsg = makeMessage('01', { serverId: TRIGGER_1 })
    const botReply = makeMessage('02', {
      serverId: REPLY_1,
      senderKind: 'bot',
      senderBotId: BOT_A,
      kind: 'bot_reply',
      body: 'Done!',
      metadata: { answers_message_id: TRIGGER_1 }
    })
    const run = makeRun()
    const endedCompleted: EndedAgentRunView = {
      runId: run.runId,
      botId: BOT_A,
      outcome: 'completed',
      replyMessageId: REPLY_1,
      triggerMessageId: TRIGGER_1
    }

    const t0 = reconcileAgentRunsState(
      createEmptyReconciledAgentRunsState(CONV_A),
      CONV_A,
      [run],
      [userMsg]
    )
    expect(t0.visibleRuns).toEqual([run])
    expect(t0.settlingRunIds).toEqual([])

    // agent_run.completed clears activeRuns before history refetch resolves.
    const t1 = reconcileAgentRunsState(t0.nextState, CONV_A, [], [userMsg], [endedCompleted])
    expect(t1.visibleRuns).toEqual([run])
    expect(t1.settlingRunIds).toEqual(['run-1'])

    // History resolves with the Bot reply -> clears on the exact same step.
    const t2 = reconcileAgentRunsState(
      t1.nextState,
      CONV_A,
      [],
      [userMsg, botReply],
      [endedCompleted]
    )
    expect(t2.visibleRuns).toEqual([])
    expect(t2.settlingRunIds).toEqual([])
  })

  it('never drops Working when a bot_invited system notice for the same Bot arrives between trigger and reply', () => {
    const userMsg = makeMessage('01', { serverId: TRIGGER_1, serverSeq: 1, body: '@Alpha hi' })
    const invitedEvent = makeMessage('02', {
      serverSeq: 2,
      senderKind: 'system',
      senderBotId: BOT_A,
      kind: 'event',
      body: 'Invited bot Alpha',
      metadata: { event: 'bot_invited', bot_id: BOT_A, display_name: 'Alpha' }
    })
    // Even if a server/event notice carried senderKind: 'bot' with kind: 'event', it must NOT satisfy reply matching.
    const misattributedInvite = makeMessage('03', {
      serverSeq: 3,
      senderKind: 'bot',
      senderBotId: BOT_A,
      kind: 'event',
      body: 'Invited bot Alpha',
      metadata: { event: 'bot_invited', bot_id: BOT_A, display_name: 'Alpha' }
    })
    const realReply = makeMessage('04', {
      serverId: REPLY_1,
      serverSeq: 4,
      senderKind: 'bot',
      senderBotId: BOT_A,
      kind: 'bot_reply',
      body: 'Hi! Ready to help.',
      metadata: { answers_message_id: TRIGGER_1 }
    })
    const run = makeRun()
    const endedCompleted: EndedAgentRunView = {
      runId: run.runId,
      botId: BOT_A,
      outcome: 'completed',
      replyMessageId: REPLY_1,
      triggerMessageId: TRIGGER_1
    }

    const t0 = reconcileAgentRunsState(
      createEmptyReconciledAgentRunsState(CONV_A),
      CONV_A,
      [run],
      [userMsg]
    )
    expect(t0.visibleRuns).toEqual([run])

    // bot_invited notices arrive while run is active -> Working stays visible.
    const t1 = reconcileAgentRunsState(
      t0.nextState,
      CONV_A,
      [run],
      [userMsg, invitedEvent, misattributedInvite]
    )
    expect(t1.visibleRuns).toEqual([run])

    // Run completes while reply message hasn't arrived yet -> Working STILL stays visible.
    const t2 = reconcileAgentRunsState(
      t1.nextState,
      CONV_A,
      [],
      [userMsg, invitedEvent, misattributedInvite],
      [endedCompleted]
    )
    expect(t2.visibleRuns).toEqual([run])
    expect(t2.settlingRunIds).toEqual(['run-1'])

    // Real Bot reply arrives -> Working clears on the exact same step.
    const t3 = reconcileAgentRunsState(
      t2.nextState,
      CONV_A,
      [],
      [userMsg, invitedEvent, misattributedInvite, realReply],
      [endedCompleted]
    )
    expect(t3.visibleRuns).toEqual([])
    expect(t3.settlingRunIds).toEqual([])
  })

  it('clears Working immediately when a typed bot_reply begins with Invited bot or carries event metadata', () => {
    const userMsg = makeMessage('01', { serverId: TRIGGER_1, serverSeq: 1 })
    const typedReply = makeMessage('02', {
      serverId: REPLY_1,
      serverSeq: 2,
      senderKind: 'bot',
      senderBotId: BOT_A,
      kind: 'bot_reply',
      body: 'Invited bot Alpha to help review the rollout.',
      metadata: { event: 'bot_invited', answers_message_id: TRIGGER_1 }
    })
    const run = makeRun()
    const endedCompleted: EndedAgentRunView = {
      runId: run.runId,
      botId: BOT_A,
      outcome: 'completed',
      replyMessageId: REPLY_1,
      triggerMessageId: TRIGGER_1
    }

    const t0 = reconcileAgentRunsState(
      createEmptyReconciledAgentRunsState(CONV_A),
      CONV_A,
      [run],
      [userMsg]
    )
    const t1 = reconcileAgentRunsState(
      t0.nextState,
      CONV_A,
      [],
      [userMsg, typedReply],
      [endedCompleted]
    )
    expect(t1.visibleRuns).toEqual([])
    expect(t1.settlingRunIds).toEqual([])
  })

  it('hides an active run immediately when its Bot reply arrives first (no duplicate flash)', () => {
    const userMsg = makeMessage('01')
    const botReply = makeMessage('02', {
      senderKind: 'bot',
      senderBotId: BOT_A,
      kind: 'bot_reply',
      body: 'Here you go'
    })
    const run = makeRun({ triggerMessageId: null })

    const t0 = reconcileAgentRunsState(
      createEmptyReconciledAgentRunsState(CONV_A),
      CONV_A,
      [run],
      [userMsg]
    )
    expect(t0.visibleRuns).toEqual([run])

    // Reply arrives while activeRuns still lists the run.
    const t1 = reconcileAgentRunsState(t0.nextState, CONV_A, [run], [userMsg, botReply])
    expect(t1.visibleRuns).toEqual([])

    // Later agent_run.completed clears activeRuns -> stays empty.
    const t2 = reconcileAgentRunsState(t1.nextState, CONV_A, [], [userMsg, botReply])
    expect(t2.visibleRuns).toEqual([])
  })

  it('preserves a new active run when historical Bot replies load after the run starts', () => {
    const olderTriggerId = ServerMessageIdSchema.parse('0193a600-0000-7000-8000-000000000099')
    const oldBotReply = makeMessage('01', {
      senderKind: 'bot',
      senderBotId: BOT_A,
      kind: 'bot_reply',
      body: 'Earlier answer',
      metadata: { answers_message_id: olderTriggerId },
      createdAt: '2026-12-08T17:00:00.000Z'
    })
    const run = makeRun({
      triggerMessageId: TRIGGER_1,
      startedAt: Date.parse('2026-12-08T18:01:00.000Z')
    })

    // Run observed while initial history is still empty (baselineIds empty).
    const t0 = reconcileAgentRunsState(
      createEmptyReconciledAgentRunsState(CONV_A),
      CONV_A,
      [run],
      []
    )
    expect(t0.visibleRuns).toEqual([run])

    // Initial history resolves with an older Bot reply from an earlier turn -> Working must stay mounted!
    const t1 = reconcileAgentRunsState(t0.nextState, CONV_A, [run], [oldBotReply])
    expect(t1.visibleRuns).toEqual([run])
  })

  it('clears immediately on quiet/canceled outcomes, clears after expiry, and resets on conversation switch', () => {
    const userMsg = makeMessage('01')
    const run = makeRun()

    const t0 = reconcileAgentRunsState(
      createEmptyReconciledAgentRunsState(CONV_A),
      CONV_A,
      [run],
      [userMsg]
    )

    // Quiet or canceled run clears immediately without waiting for the safety timer.
    const canceled = reconcileAgentRunsState(
      t0.nextState,
      CONV_A,
      [],
      [userMsg],
      [
        {
          runId: run.runId,
          botId: BOT_A,
          outcome: 'canceled',
          replyMessageId: null,
          triggerMessageId: TRIGGER_1
        }
      ]
    )
    expect(canceled.visibleRuns).toEqual([])

    // Unknown/completed run enters settling and clears once expired.
    const t1 = reconcileAgentRunsState(t0.nextState, CONV_A, [], [userMsg])
    expect(t1.visibleRuns).toEqual([run])

    const t2 = reconcileAgentRunsState(t1.nextState, CONV_A, [], [userMsg], [], new Set(['run-1']))
    expect(t2.visibleRuns).toEqual([])

    // Switching conversations never leaks a settling run into the new conversation.
    const switched = reconcileAgentRunsState(t1.nextState, CONV_B, [], [])
    expect(switched.visibleRuns).toEqual([])
  })
})

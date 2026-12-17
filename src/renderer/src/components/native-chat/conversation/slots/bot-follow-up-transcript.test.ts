import { compareNativeChatTranscriptMessages } from '../../../../../../shared/native-chat/transcript/native-chat-transcript-projection'
import { expect, it } from 'vitest'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission,
  AgentJournalMessageItem
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { createStructuredAgentSessionMessageProjection } from '../../../../../../shared/agent-session/view/structured-agent-session-message-stream'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { steeringQueuedMessageEchoes } from '../../queue/structured-agent-session-sending-queued-cards'
import { buildNativeChatTranscriptSlots } from './native-chat-transcript-slots'
import {
  nativeChatSlotKey,
  splitNativeChatSlotsWaitingBehindLiveTurn
} from './native-chat-transcript-slot-selection'

const turn: AgentJournalRenderItem = {
  itemId: 'turn',
  body: { kind: 'turn', turnId: 'root', state: 'running' },
  sequence: 1,
  revision: 0,
  observedAt: 1
}
const answer: AgentJournalRenderItem = {
  ...turn,
  itemId: 'reply',
  sequence: 8,
  turnScope: { kind: 'turn', turnItemId: 'turn' },
  body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'BETA' }] }
}
function correction(id: string, sequence: number, blocks: AgentJournalMessageItem['blocks']) {
  const body: AgentJournalMessageItem = { kind: 'message', role: 'user', blocks }
  const echo = { body, queuedAt: 2, clientMessageId: id, steerIntoTurnItemId: 'turn' }
  const send: AgentJournalSubmission = {
    clientMessageId: `claim-${id}`,
    queuedMessageId: id,
    ownerBotId: 'helper',
    steerIntoTurnItemId: 'turn',
    submittedSequence: sequence,
    fence: 1,
    payloadFingerprint: id,
    dispatchState: 'accepted',
    providerItemId: null,
    reason: null,
    submittedAt: 2,
    resolvedAt: 3,
    answeredInTurn: { via: 'steer', turnItemId: 'turn' }
  }
  const item: AgentJournalRenderItem = {
    ...answer,
    itemId: agentJournalSubmissionKey(send.clientMessageId),
    sequence,
    body
  }
  return { echo, send, item }
}
const text = correction('text', 3, [{ type: 'text', text: 'Only BETA' }])
const picture = correction('image', 5, [{ type: 'image-ref', path: '/fixture/sample.png' }])
const items = [turn, text.item, picture.item]
const sends = [text.send, picture.send]
const echoes = [text.echo, picture.echo]

it('keeps one ordered slot per correction across the local echo, queue, claim, provider acceptance, pickup and reload', () => {
  const project = createStructuredAgentSessionMessageProjection()
  function check(messages: ReturnType<typeof project>, waiting = true) {
    const users = messages.filter((row) => row.role === 'user')
    expect(users.map((row) => row.blocks)).toEqual(echoes.map((e) => e.body.blocks))
    expect(users.map((row) => row.botFollowUp?.waiting)).toEqual([waiting, waiting])
    const slots = buildNativeChatTranscriptSlots({
      messages: users,
      turnKeys: ['ask', 'ask'],
      liveTurnKey: 'ask',
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(['ask']),
      isWorking: waiting,
      lifecycleWorking: false,
      botAnswers: true
    })
    const opener = {
      ...text.send,
      clientMessageId: 'opening',
      dispatchState: 'pending' as const,
      handedOverAt: 1
    }
    const start = {
      ...text.item,
      itemId: agentJournalSubmissionKey(opener.clientMessageId),
      turnScope: { kind: 'thread' as const }
    }
    const split = splitNativeChatSlotsWaitingBehindLiveTurn(slots, [start], false, [opener], {
      working: true
    })
    expect(split.waitingSlots).toHaveLength(0)
    expect(slots.map(nativeChatSlotKey)).toEqual(['text', 'image'].map(agentJournalSubmissionKey))
  }
  check(project([turn], echoes, []))
  check(project([turn], echoes, sends))
  check(
    project(
      [turn],
      [
        { ...text.echo, steerIntoTurnItemId: undefined, botSteer: true, steers: true },
        picture.echo
      ],
      []
    )
  )
  check(
    project([turn, text.item], echoes, [
      { ...text.send, dispatchState: 'pending', answeredInTurn: null }
    ])
  )
  check(
    project(items, echoes, [
      { ...text.send, dispatchState: 'pending', answeredInTurn: null },
      picture.send
    ])
  )
  const inFlight = { ...picture.send, dispatchState: 'unknown' as const, answeredInTurn: null }
  check(project(items, echoes, [text.send, inFlight]))
  const admitted = project(items, echoes, [
    text.send,
    { ...inFlight, recovered: true, awaitingSteerReceipt: true }
  ])
  check(admitted)
  expect(admitted.at(-1)).toMatchObject({
    deliveryState: 'unknown',
    queuedMessageId: 'image',
    awaitingSteerReceipt: true
  })
  expect(project(items, echoes, sends).at(-1)?.awaitingSteerReceipt).toBeUndefined()
  expect(
    project(items, echoes, [text.send, { ...inFlight, recovered: true }]).at(-1)?.botFollowUp
      ?.waiting
  ).toBe(false)
  check(project(items, echoes, sends))
  check(
    project(
      [...items, { ...answer, turnScope: { kind: 'turn', turnItemId: 'other' } }],
      echoes,
      sends
    )
  )
  check(project([...items, answer], echoes, sends), false)
  check(createStructuredAgentSessionMessageProjection()([...items, answer], [], sends), false)
})

it('ignores revisions to earlier work but releases the clock at turn end without an answer', () => {
  const project = createStructuredAgentSessionMessageProjection()
  const earlier = { ...answer, sequence: 2 }
  project([turn, earlier, text.item], [], sends)
  const next = project([turn, { ...earlier, revision: 1 }, text.item], [], sends)
  expect(next.at(-1)?.botFollowUp?.waiting).toBe(true)
  expect(
    project(
      [{ ...turn, body: { kind: 'turn', turnId: 'root', state: 'completed' } }, text.item],
      [],
      sends
    ).at(-1)?.botFollowUp?.waiting
  ).toBe(false)
  expect(
    project(items, [], [{ ...text.send, ownerBotId: undefined }])[0]?.botFollowUp
  ).toBeUndefined()
})

it('keeps opener before Claude-to-Codex failover divider and preserves follow-up order through pickup', () => {
  const project = createStructuredAgentSessionMessageProjection()
  const opener: AgentJournalRenderItem = {
    itemId: agentJournalSubmissionKey('opener-op'),
    sequence: 1,
    revision: 0,
    observedAt: 1,
    turnScope: { kind: 'thread' },
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Start the task' }] }
  }
  const failedTurn: AgentJournalRenderItem = {
    itemId: 'claude-turn-1',
    sequence: 2,
    revision: 1,
    observedAt: 2,
    turnScope: { kind: 'thread' },
    body: {
      kind: 'turn',
      turnId: 'claude-1',
      userItemId: opener.itemId,
      state: 'completed',
      outcome: 'failure'
    }
  }
  const divider: AgentJournalRenderItem = {
    itemId: agentJournalSubmissionKey('idle-harness-switch:1'),
    sequence: 3,
    revision: 1,
    observedAt: 3,
    turnScope: { kind: 'thread' },
    body: {
      kind: 'status',
      presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
      text: 'Switched from Claude Chat to Codex Chat',
      harnessSwitch: { fromAgent: 'claude', toAgent: 'codex', toModel: 'gpt-6.3-astra' }
    }
  }
  const codexTurn: AgentJournalRenderItem = {
    itemId: 'codex-turn-2',
    sequence: 4,
    revision: 0,
    observedAt: 4,
    turnScope: { kind: 'thread' },
    body: { kind: 'turn', turnId: 'codex-2', state: 'running' }
  }
  const early = correction('early-op', 5, [{ type: 'text', text: 'Add dark mode' }])
  const post = correction('post-op', 6, [{ type: 'text', text: 'Check tests too' }])
  const earlySend: AgentJournalSubmission = {
    ...early.send,
    steerIntoTurnItemId: codexTurn.itemId,
    answeredInTurn: { via: 'steer', turnItemId: codexTurn.itemId }
  }
  const postSend: AgentJournalSubmission = {
    ...post.send,
    steerIntoTurnItemId: codexTurn.itemId,
    answeredInTurn: { via: 'steer', turnItemId: codexTurn.itemId }
  }
  const earlyItem: AgentJournalRenderItem = {
    ...early.item,
    turnScope: { kind: 'turn', turnItemId: codexTurn.itemId }
  }
  const postItem: AgentJournalRenderItem = {
    ...post.item,
    turnScope: { kind: 'turn', turnItemId: codexTurn.itemId }
  }
  const codexReply: AgentJournalRenderItem = {
    itemId: 'codex-reply-2',
    sequence: 7,
    revision: 0,
    observedAt: 7,
    turnScope: { kind: 'turn', turnItemId: codexTurn.itemId },
    body: {
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Done with dark mode and tests.' }]
    }
  }

  // While waiting before Codex picks up the follow-ups:
  const waitingMessages = project(
    [opener, failedTurn, divider, codexTurn, earlyItem],
    [
      { ...early.echo, steerIntoTurnItemId: codexTurn.itemId },
      { ...post.echo, steerIntoTurnItemId: codexTurn.itemId }
    ],
    [earlySend]
  ).sort(compareNativeChatTranscriptMessages)
  const waitingIds = waitingMessages.map((row) =>
    row.botFollowUp ? agentJournalSubmissionKey(row.botFollowUp.operationId) : row.id
  )
  expect(waitingIds).toEqual([
    opener.itemId,
    divider.itemId,
    agentJournalSubmissionKey('early-op'),
    agentJournalSubmissionKey('post-op')
  ])
  expect(waitingIds.indexOf(divider.itemId)).toBeGreaterThan(waitingIds.indexOf(opener.itemId))
  expect(
    waitingMessages.filter((row) => row.role === 'user').map((row) => row.botFollowUp?.waiting)
  ).toEqual([undefined, true, true])

  // After Codex claims both follow-ups and replies:
  const settledMessages = project(
    [opener, failedTurn, divider, codexTurn, earlyItem, postItem, codexReply],
    [
      { ...early.echo, steerIntoTurnItemId: codexTurn.itemId },
      { ...post.echo, steerIntoTurnItemId: codexTurn.itemId }
    ],
    [earlySend, postSend]
  ).sort(compareNativeChatTranscriptMessages)
  expect(
    settledMessages.map((row) =>
      row.botFollowUp ? agentJournalSubmissionKey(row.botFollowUp.operationId) : row.id
    )
  ).toEqual([
    opener.itemId,
    divider.itemId,
    agentJournalSubmissionKey('early-op'),
    agentJournalSubmissionKey('post-op'),
    codexReply.itemId
  ])
  expect(
    settledMessages.filter((row) => row.role === 'user').map((row) => row.botFollowUp?.waiting)
  ).toEqual([undefined, false, false])
})

it('deduplicates echoes by canonical operation id across fallback claims and keeps intentional identical sends distinct', () => {
  const project = createStructuredAgentSessionMessageProjection()
  const fallbackSend: AgentJournalSubmission = {
    clientMessageId: 'claim-fallback',
    queuedMessageId: 'queued-op',
    ownerBotId: 'helper',
    fence: 1,
    payloadFingerprint: 'fp',
    dispatchState: 'accepted',
    providerItemId: null,
    reason: null,
    submittedAt: 2,
    resolvedAt: 3,
    answeredInTurn: { via: 'start', turnItemId: 'turn-2' }
  }
  const fallbackBody: AgentJournalMessageItem = {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: 'Fallback message' }]
  }
  const fallbackItem: AgentJournalRenderItem = {
    itemId: agentJournalSubmissionKey(fallbackSend.clientMessageId),
    sequence: 4,
    revision: 0,
    observedAt: 4,
    body: fallbackBody
  }
  const fallbackEcho = {
    clientMessageId: 'queued-op',
    body: fallbackBody,
    queuedAt: 2,
    phase: 'recorded' as const
  }
  // Even without steerIntoTurnItemId and with duplicate optimistic copies, renders exactly once.
  const deduped = project([fallbackItem], [fallbackEcho, fallbackEcho], [fallbackSend])
  expect(deduped.filter((row) => row.role === 'user')).toHaveLength(1)

  // Two intentional identical rapid follow-ups (distinct operation IDs) both render once in order.
  const dupA = correction('dup-a', 5, [{ type: 'text', text: 'dqwq' }])
  const dupB = correction('dup-b', 6, [{ type: 'text', text: 'dqwq' }])
  const intentional = project([turn], [dupA.echo, dupB.echo], [])
    .filter((row) => row.role === 'user')
    .sort(compareNativeChatTranscriptMessages)
  expect(intentional.map((row) => row.botFollowUp?.operationId)).toEqual(['dup-a', 'dup-b'])

  // Steering queue echo stays visible until its claimed journal row lands, then yields without flicker.
  const queued = [
    {
      messageId: 'text',
      position: 1,
      body: text.echo.body,
      state: 'waiting' as const,
      steers: true as const,
      botSteer: true as const
    }
  ]
  expect(
    steeringQueuedMessageEchoes(
      queued,
      [text.send],
      [],
      { agentWorking: true, queuePaused: false },
      [turn]
    )
  ).toHaveLength(1)
  expect(
    steeringQueuedMessageEchoes(
      queued,
      [text.send],
      [],
      { agentWorking: true, queuePaused: false },
      [turn, text.item]
    )
  ).toHaveLength(0)
})

it('keeps an earlier host correction ahead of a new optimistic send with a newer cursor', () => {
  const project = createStructuredAgentSessionMessageProjection()
  const users = project(
    [turn],
    [
      { ...text.echo, botSteer: true, queuedAt: null },
      { ...picture.echo, afterSequence: 10 }
    ],
    []
  )
    .filter((row) => row.role === 'user')
    .sort(compareNativeChatTranscriptMessages)
  expect(users.map((row) => row.botFollowUp?.operationId)).toEqual(['text', 'image'])
})

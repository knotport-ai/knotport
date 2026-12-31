import {
  projectQueuedMessageCards,
  headSteerableQueuedMessageCard
} from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import type { AgentSessionQueuedMessage } from '../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import { createQueueBatchCardSource } from '../../../../../shared/agent-session/view/structured-agent-session-queue-batch'
import { botOwnsChatSession } from '../../../../../shared/bots/bot-chat-identity'
import { expect, it } from 'vitest'
import { nativeChatSendFollowUp } from '../../../../../shared/native-chat/input/composer/native-chat-follow-up-behavior'
import { botTurnIntent } from '../../../../../shared/bots/bot-turn-intent'
import { claudeGroupedQuestionPromptItems } from '../prompts/native-chat-structured-question-test-fixtures'
import { structuredAgentSessionSendQueues } from './structured-agent-session-queue-request'
import { steeringQueuedMessageEchoes } from './structured-agent-session-sending-queued-cards'

it.each(
  ['home', 'side', 'task'].flatMap((sessionId) =>
    [true, false].map((preference) => ({ sessionId, preference }))
  )
)(
  'uses one Bot send action in $sessionId with workspace queue preference $preference',
  ({ sessionId, preference }) => {
    const queue = {
      capability: 'supported' as const,
      followUpsQueue: preference,
      isWorking: true,
      stopping: false,
      session: {},
      prompts: []
    }
    const target = botTurnIntent(
      [
        {
          itemId: 'observed',
          sequence: 2,
          observedAt: 1,
          revision: 0,
          body: { kind: 'turn', turnId: 'active', state: 'running' }
        }
      ],
      'epoch',
      'active'
    )
    const identity = { id: 'helper', chatSessionId: 'home' }
    const bot = { ...queue, botChat: botOwnsChatSession(identity, sessionId), ...target }
    expect(nativeChatSendFollowUp((alt) => structuredAgentSessionSendQueues(bot, alt))).toEqual({
      action: 'steer',
      offersChoice: false
    })
    expect(structuredAgentSessionSendQueues({ ...bot, stopping: true })).toBe(true)
    expect(structuredAgentSessionSendQueues({ ...queue, botChat: true })).toBe(true)
    expect(structuredAgentSessionSendQueues(queue)).toBe(preference)
    expect(structuredAgentSessionSendQueues(queue, true)).toBe(!preference)
  }
)

it('offers Steer only for a live eligible card and never duplicates a waiting bubble', () => {
  const message = {
    messageId: 'one',
    position: 1,
    state: 'waiting',
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Draft' }] }
  } as const
  const session = { agentWorking: true, steersInTranscript: true } as const
  const body = { ...message.body, blocks: [...message.body.blocks] }
  const project = (fields: { steers?: true; botSteer?: true; waitsForAgent?: true }) =>
    projectQueuedMessageCards([{ ...message, body, ...fields }], [], session)
  expect(headSteerableQueuedMessageCard(project({}))).toBeTruthy()
  expect(headSteerableQueuedMessageCard(project({ waitsForAgent: true }))).toBeNull()
  expect(project({ steers: true, botSteer: true })).toEqual([])
})

it('keeps a steer the running turn cannot take in the queue, with its reason and no echo', () => {
  const session = { agentWorking: true, queuePaused: false }
  const message = {
    messageId: 'one',
    position: 1,
    state: 'waiting' as const,
    steers: true as const,
    body: {
      kind: 'message' as const,
      role: 'user' as const,
      blocks: [{ type: 'text' as const, text: 'Draft' }]
    }
  }
  const waiting = { ...message, waitsForAgent: true as const, waitReason: 'options' as const }
  const cards = (queued: AgentSessionQueuedMessage) =>
    projectQueuedMessageCards([queued], [], { ...session, steersInTranscript: true })
  const echoes = (queued: AgentSessionQueuedMessage) =>
    steeringQueuedMessageEchoes([queued], [], [], session)

  expect(cards(waiting)).toMatchObject([
    { messageId: 'one', waitsForAgent: true, waitReason: 'options' }
  ])
  expect(echoes(waiting)).toEqual([])
  // Once the turn can take it, it reads as sent, in the conversation alone.
  expect(cards(message)).toEqual([])
  expect(echoes(message)).toMatchObject([{ clientMessageId: 'one' }])
})

it.each([true, false])(
  'keeps comments out of the active question even with alternate send (bot %s)',
  (botChat) => {
    const queue = {
      botChat,
      steerIntoTurnItemId: 'current',
      capability: 'supported' as const,
      followUpsQueue: false,
      isWorking: true,
      stopping: false,
      session: {},
      prompts: claudeGroupedQuestionPromptItems
    }
    expect(nativeChatSendFollowUp((alt) => structuredAgentSessionSendQueues(queue, alt))).toEqual({
      action: 'queue',
      offersChoice: false
    })
    expect(structuredAgentSessionSendQueues({ ...queue, capability: 'unsupported' })).toBe(false)
    expect(structuredAgentSessionSendQueues({ ...queue, prompts: [] })).toBe(false)
  }
)

it('shows a live change on one card of a longer queue without a new queue revision', () => {
  const cards = ['one', 'two'].map((messageId, position) => ({
    messageId,
    position,
    state: 'waiting' as const,
    body: { kind: 'message' as const, role: 'user' as const, blocks: [] },
    ...(position === 0 ? { batchRevision: 'same' } : {})
  }))
  const source = createQueueBatchCardSource()
  expect(source(cards)).toBe(cards)
  expect(source([{ ...cards[0]!, batchBlock: 'working' }, cards[1]!])).toBe(cards)
  for (const live of [
    { waitsForAgent: true, waitReason: 'starting' },
    { waitsForAgent: true, waitReason: 'starting', sendWhenReady: true },
    {}
  ] as const) {
    const next = [cards[0]!, { ...cards[1]!, ...live }]
    expect(source(next)).toBe(next)
  }
})

import {
  projectQueuedMessageCards,
  headSteerableQueuedMessageCard
} from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import { botOwnsChatSession } from '../../../../../shared/bots/bot-chat-identity'
import { expect, it } from 'vitest'
import { nativeChatSendFollowUp } from '../../../../../shared/native-chat/input/composer/native-chat-follow-up-behavior'
import { botTurnIntent } from '../../../../../shared/bots/bot-turn-intent'
import { claudeGroupedQuestionPromptItems } from '../prompts/native-chat-structured-question-test-fixtures'
import { structuredAgentSessionSendQueues } from './structured-agent-session-queue-request'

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

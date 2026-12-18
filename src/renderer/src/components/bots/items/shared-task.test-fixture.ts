import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { SharedTaskView } from '../../../../../shared/bots/shared-task-approval'

export const coordinatorBot = makeTestBot({
  id: 'bot-coordinator',
  name: 'Coordinator',
  hostId: 'local',
  chatSessionId: 'sess-coordinator'
})

export const specialistBot = makeTestBot({
  id: 'bot-specialist',
  name: 'Specialist',
  hostId: 'local',
  chatSessionId: 'sess-specialist'
})

export function makeSharedView(overrides?: {
  waiting?: boolean
  answered?: boolean
  answerText?: string
  ended?: 'replaced' | 'skipped' | 'closed' | null
}): SharedTaskView {
  return {
    id: 'task:uid-origin:uid-mirror',
    kind: 'handoff',
    origin: {
      uid: 'uid-origin',
      botId: specialistBot.id,
      chatId: specialistBot.chatSessionId!,
      number: 18,
      name: specialistBot.name,
      title: 'Push cover branch'
    },
    mirror: {
      uid: 'uid-mirror',
      botId: coordinatorBot.id,
      chatId: coordinatorBot.chatSessionId!,
      sessionId: coordinatorBot.chatSessionId!,
      number: 42,
      name: coordinatorBot.name,
      title: 'Coordinate release'
    },
    question: {
      event: 101,
      eventId: 'e101',
      askedAt: 1_700_000_000_000,
      context: 'Branch cover-fix is ready to push.',
      intent: 'decision',
      waiting: overrides?.waiting ?? true,
      ended: overrides?.ended ?? null,
      lines: [
        {
          question: 'Approve pushing cover-fix?',
          options: [{ label: 'Approve push', recommended: true }, { label: 'Decline' }],
          answered: overrides?.answered ?? false,
          ...(overrides?.answerText ? { answerText: overrides.answerText } : {})
        }
      ]
    }
  }
}

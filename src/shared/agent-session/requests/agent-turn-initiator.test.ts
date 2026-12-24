import { expect, it } from 'vitest'
import type { AgentJournalItemBody } from '../journal/agent-session-journal-types'
import type {
  AgentMessageSender,
  AgentMessageSource
} from '../journal/agent-session-message-source'
import { agentMessageInitiator, type AgentTurnInitiator } from './agent-turn-initiator'

type UserMessage = Extract<AgentJournalItemBody, { kind: 'message' }>
const user = (extra: Partial<UserMessage> = {}): AgentJournalItemBody => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'Go on' }],
  ...extra
})

const mailFrom = (...senders: Partial<AgentMessageSender>[]): AgentMessageSource => ({
  kind: 'agent',
  senders: senders.map((sender) => ({
    party: { address: 'worker', terminalHandle: null, knotportSessionId: null },
    name: 'Worker',
    ...sender
  })),
  orchestration: null
})

it.each<[string, AgentJournalItemBody | undefined, AgentTurnInitiator]>([
  ['a typed message', user(), 'person'],
  ['a message this build cannot find', undefined, 'person'],
  ['a scheduled run', user({ origin: 'automation-run' }), 'automation'],
  ['a message another agent typed', user({ typedBy: { by: 'agent' } }), 'agent'],
  ['mail from an agent', user({ from: mailFrom({}) }), 'agent'],
  [
    'a person’s message sent through agent mail',
    user({ from: mailFrom({}, { person: { accountId: 'acct_ava' } }) }),
    'person'
  ]
])('reads %s', (_name, body, expected) => {
  expect(agentMessageInitiator(body)).toBe(expected)
})

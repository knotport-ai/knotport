import { describe, expect, it } from 'vitest'
import type { AutomationRunMessage } from '../../../automations/automation-run-message'
import { CONNECTOR_SOURCES } from '../../../connectors/external-conversation-link'
import type { NativeChatBlock } from '../../../native-chat/native-chat-types'
import { agentJournalSubmissionKey } from '../../journal/agent-session-journal-item-key'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../journal/agent-session-journal-types'
import type { AgentMessageSource } from '../../journal/agent-session-message-source'
import { DISPATCH_REJECTED_CANCELLED } from '../../requests/structured-agent-session-dispatch-rejection'
import { projectStructuredAgentSessionMessages } from '../structured-agent-session-message-projection'
import {
  assistantReplyProse,
  isHumanRequestMessage,
  projectAgentSessionConversationOutline
} from './agent-session-conversation-outline'

type MessageBody = Extract<AgentJournalItemBody, { kind: 'message' }>

function user(
  itemId: string,
  sequence: number,
  extra: Partial<MessageBody> = {},
  blocks: NativeChatBlock[] = [{ type: 'text', text: `Words of ${itemId}` }]
): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    sequence,
    observedAt: sequence,
    body: { kind: 'message', role: 'user', blocks, ...extra }
  }
}

const WORKER_MAIL: AgentMessageSource = {
  kind: 'agent',
  senders: [
    {
      party: { address: 'worker', terminalHandle: null, knotportSessionId: null },
      name: 'Worker'
    }
  ],
  orchestration: null
}

const RUN: AutomationRunMessage = {
  runId: 'run-1',
  automation: {
    id: 'automation-1',
    name: 'Morning digest',
    enabled: true,
    nextRunAt: 0,
    updatedAt: 0,
    dtstart: 0,
    rrule: '',
    workspaceId: 'workspace-1'
  },
  trigger: 'scheduled',
  instructionsLength: 0
}

const ASKER: NonNullable<MessageBody['asker']> = {
  source: CONNECTOR_SOURCES[0],
  userId: 'U1',
  name: 'Sam',
  role: 'member',
  place: { kind: 'channel', id: 'C1' }
}

const withdrawn = (clientMessageId: string): AgentJournalSubmission => ({
  clientMessageId,
  fence: 1,
  payloadFingerprint: clientMessageId,
  dispatchState: 'rejected',
  providerItemId: null,
  reason: DISPATCH_REJECTED_CANCELLED,
  submittedAt: 1,
  resolvedAt: 2
})

describe('assistantReplyProse', () => {
  it('leaves out code fenced with tildes, as with backticks', () => {
    const text = ['Run this:', '~~~sh', 'pnpm install', '~~~', 'Then restart.'].join('\n')

    expect(assistantReplyProse([{ type: 'text', text }])).toBe('Run this: Then restart.')
  })

  it('keeps a backtick block open across a tilde line inside it', () => {
    const text = ['Example:', '```md', '~~~', 'hidden code', '```', 'Then restart.'].join('\n')

    expect(assistantReplyProse([{ type: 'text', text }])).toBe('Example: Then restart.')
  })
})

describe('human requests in the outline', () => {
  const items = [
    user('typed', 1),
    user('picture', 2, {}, [{ type: 'image-ref', path: '/pictures/chart.png' }]),
    user('run', 3, { origin: 'automation-run', automationRun: RUN }),
    user('mail', 4, { from: WORKER_MAIL }),
    user('created', 5, { origin: 'bot-created' }),
    user('card', 6, { origin: 'card-answer' }),
    user('asked-elsewhere', 7, { origin: 'connector', asker: ASKER }),
    user('paired', 8, {
      typedBy: { by: 'device', deviceId: 'device-1', account: 'Sam', accountId: 'account-2' }
    }),
    user(agentJournalSubmissionKey('taken-back'), 9),
    user('app', 10, { origin: 'connector', asker: { ...ASKER, app: true } }),
    user('their-bot', 11, {
      origin: 'connector',
      asker: { ...ASKER, via: { userId: 'U2', name: 'Helper' } }
    })
  ]
  const submissions = [withdrawn('taken-back')]

  it('marks what a person wrote, wherever they wrote it, and lists a run without the mark', () => {
    const entries = projectAgentSessionConversationOutline(items, submissions)
    expect(entries.map(({ itemId, humanRequest }) => [itemId, humanRequest])).toEqual([
      ['typed', true],
      ['picture', true],
      ['run', undefined],
      ['asked-elsewhere', true],
      ['paired', true],
      ['app', undefined],
      ['their-bot', undefined]
    ])
    // Older clients read the entry as they always did.
    expect(entries[2]).toEqual({
      itemId: 'run',
      sequence: 3,
      preview: 'Morning digest',
      imageCount: 0
    })
  })

  it.each<[string, Partial<MessageBody>]>([
    ['an automation that left no run', { origin: 'automation-run' }],
    [
      'an automation whose run cannot be read',
      { origin: 'automation-run', automationRun: JSON.parse('{"runId":7}') }
    ],
    ['an automation known only by its source', { memorySource: 'Deploys' }],
    ['an agent that named no sender', { typedBy: { by: 'agent' } }],
    ['an agent on a paired device', { typedBy: { by: 'agent', deviceId: 'device-1', own: true } }],
    ['an agent whose sender cannot be read', { from: JSON.parse('{"kind":7}') }]
  ])('lists what was sent by %s without the mark, loaded or not', (_sender, extra) => {
    const sent = [user('typed', 1), user('sent', 2, extra)]
    expect(
      projectAgentSessionConversationOutline(sent, []).map(({ itemId, humanRequest }) => [
        itemId,
        humanRequest
      ])
    ).toEqual([
      ['typed', true],
      ['sent', undefined]
    ])
    const drawn = projectStructuredAgentSessionMessages(sent, [], [])
    // It draws as the message it always was.
    expect(drawn.map(({ id }) => id)).toEqual(['typed', 'sent'])
    expect(drawn.map(isHumanRequestMessage)).toEqual([true, false])
  })

  it('agrees with the rows a client draws once their page is loaded', () => {
    const drawn = projectStructuredAgentSessionMessages(items, [], submissions)
    expect(drawn.find(({ id }) => id.endsWith('taken-back'))?.stoppedBeforeStart).toBe(true)
    expect(drawn.filter(isHumanRequestMessage).map(({ id }) => id)).toEqual(
      projectAgentSessionConversationOutline(items, submissions)
        .filter(({ humanRequest }) => humanRequest)
        .map(({ itemId }) => itemId)
    )
  })
})

import { expect, it } from 'vitest'
import type { BotGroupRoomRow } from '../../../../../shared/bots/bot-group-room-order'
import { BOT_AGENTS } from '../../../../../shared/bot-types'
import type { BotGroupTurn } from '../../../../../shared/bots/bot-group-schema'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { timelineHits } from '../../native-chat/viewport/timeline/timeline-item'
import { botGroupTimelineItems } from './bot-group-timeline-items'

const row = (id: string, rest: Partial<BotGroupRoomRow>): BotGroupRoomRow => ({
  id,
  groupId: 'group',
  sequence: 1,
  author: { kind: 'owner' },
  text: '',
  createdAt: Date.UTC(2026, 11, 8, 18),
  turns: [],
  ...rest
})

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const BOT_ID = BotIdSchema.parse('bot_reviewer')
const DELEGATION: DelegationView = {
  id: DelegationIdSchema.parse('660e8400-e29b-41d4-a716-446655440000'),
  conversationId: ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000077'),
  originMessageId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccde0001'),
  clientOperationId: '770e8400-e29b-41d4-a716-446655440888',
  fromKind: 'person',
  fromAccountId: ME,
  fromBotId: null,
  toKind: 'bot',
  toAccountId: ME,
  toBotId: BOT_ID,
  passedFromBotId: null,
  purpose: 'handoff',
  subject: 'Verify release artifacts',
  details: '',
  passToOwner: false,
  state: 'done',
  resumeTo: null,
  questionText: null,
  questionAskerKind: null,
  questionAskerId: null,
  resultText: null,
  resultAttachmentIds: [],
  declineReason: null,
  version: 1,
  createdAt: '2026-12-08T18:00:00Z',
  updatedAt: '2026-12-08T18:00:00Z',
  settledAt: null
}

const turn = (operationId: string, botName: string, answer: string): BotGroupTurn => ({
  operationId,
  botId: botName.toLowerCase(),
  botName,
  avatar: null,
  agent: 'claude',
  sessionId: `session-${operationId}`,
  answer
})

const read = (messages: BotGroupRoomRow[], delegations: readonly DelegationView[] = []) =>
  botGroupTimelineItems({
    messages,
    delegations,
    viewerName: 'You',
    personName: (id) => id,
    botName: (id) => id
  })

it('gives a post and each bot reply to it their own tick in one row', () => {
  const items = read([
    row('post', {
      text: 'Status?',
      turns: [turn('one', 'Reviewer', 'All green.'), turn('two', 'Writer', '')]
    }),
    row('next', { text: 'Thanks', images: [{ path: '/chart.png', name: 'chart.png', bytes: 1 }] })
  ])
  expect(
    items.map(({ id, slotIndex, senderName, text }) => [id, slotIndex, senderName, text])
  ).toEqual([
    ['post', 0, 'You', 'Status?'],
    ['one', 0, 'Reviewer', 'All green.'],
    ['next', 1, 'You', 'Thanks']
  ])
  expect(items.at(-1)!.hasFile).toBe(true)
})

it('does not repeat a post drawn elsewhere', () => {
  const reply = row('post', {
    text: 'Status?',
    detached: true,
    turns: [turn('one', 'Reviewer', 'Later reply')]
  })
  expect(read([reply]).map(({ id }) => id)).toEqual(['one'])
})

const requestIds = (...input: Parameters<typeof read>): string[] =>
  read(...input)
    .filter(({ humanRequest }) => humanRequest)
    .map(({ id }) => id)

it("marks a person's posts as requests, and no bot's reply to them", () => {
  expect(
    requestIds([
      row('words', {
        text: 'Status?',
        turns: [turn('one', 'Reviewer', 'All green.')],
        remoteAsks: [
          {
            requestId: 'ask-1',
            environmentId: 'studio',
            botId: 'writer',
            chatSessionId: 'session-writer',
            computer: 'Studio',
            joinedAfter: 0,
            name: 'Writer',
            avatar: null,
            agent: BOT_AGENTS[0],
            state: 'sent',
            reply: { kind: 'answer', text: 'Drafted.' }
          }
        ]
      }),
      row('picture', { images: [{ path: '/chart.png', name: 'chart.png', bytes: 1 }] }),
      row('drawn-above', { text: 'Status?', detached: true })
    ])
  ).toEqual(['words', 'picture'])
})

const BOT = { kind: 'bot', id: 'reviewer', name: 'Reviewer' } as const
const WRITER = { id: 'writer', name: 'Writer' }

it.each<[string, Partial<BotGroupRoomRow>]>([
  [
    "an automation's run",
    {
      automationRun: {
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
    }
  ],
  ['a run this build cannot read', { memorySource: 'Webhook deploys' }],
  ['a run on outside words', { automationTaint: 'untrusted_webhook' }],
  ['an outside event', { triggeredBy: { source: 'tracker', actor: 'sam' } }],
  ['an item change', { author: BOT, fromItems: true }],
  ['a worker report', { author: BOT, fromReports: true }],
  ["a member's request", { author: BOT, requester: WRITER }],
  ["a member's mail", { author: BOT, requester: WRITER, mailFollowUp: true }]
])('keeps %s in the timeline but not as a request', (_name, rest) => {
  const rows = [row('line', { text: 'Go ahead', ...rest })]
  expect(read(rows).map(({ id }) => id)).toEqual(['line'])
  expect(requestIds(rows)).toEqual([])
})

it('keeps delegation cards for a search, whoever handed them over', () => {
  const card = (id: string, rest: Partial<DelegationView>): DelegationView => ({
    ...DELEGATION,
    id: DelegationIdSchema.parse(id),
    ...rest
  })
  const items = read(
    [row('words', { text: 'Verify the release' })],
    [
      card('660e8400-e29b-41d4-a716-446655440001', { fromKind: 'person' }),
      card('660e8400-e29b-41d4-a716-446655440002', { fromKind: 'bot', fromBotId: BOT_ID }),
      card('660e8400-e29b-41d4-a716-446655440003', {
        fromKind: 'person',
        state: 'asked_back'
      })
    ]
  )
  expect(items.filter(({ humanRequest }) => humanRequest).map(({ id }) => id)).toEqual(['words'])
  // A search still finds each by its words, and the Decisions filter finds them all.
  const none = new Set<string>()
  expect(timelineHits(items, { filter: 'all', query: 'artifacts' }, none)).toEqual([1, 2, 3])
  expect(timelineHits(items, { filter: 'decisions', query: '' }, none)).toEqual([1, 2, 3])
})

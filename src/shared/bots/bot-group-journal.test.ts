import { expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../agent-session/journal/agent-session-journal-types'
import { botGroupCompletedText } from './bot-group'
import { botGroupTurnChain } from './bot-group-turn-chain.test-fixture'
import {
  botGroupLatestOperation,
  botGroupTurnOperation,
  createBotGroupJournalIndexer,
  indexBotGroupJournal
} from './bot-group-journal'

it('keeps the reply under the operation that opened the turn when another wake steers into it', () => {
  const turnItemId = 'turn-1'
  const scope = { kind: 'turn', turnItemId } as const
  const row = (
    itemId: string,
    sequence: number,
    body: AgentJournalRenderItem['body']
  ): AgentJournalRenderItem => ({
    itemId,
    sequence,
    revision: 1,
    observedAt: sequence,
    turnScope: scope,
    body
  })
  const opener = row(agentJournalSubmissionKey('open'), 1, {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: 'Open the turn' }]
  })
  const turn = row(turnItemId, 2, {
    kind: 'turn',
    turnId: '1',
    state: 'completed',
    userItemId: opener.itemId
  })
  const steer = row(agentJournalSubmissionKey('steer'), 3, {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: 'Join the turn' }]
  })
  const tool = row('tool', 4, { kind: 'tool-call', name: 'Read', input: {}, state: 'completed' })
  const reply = row('reply', 5, {
    kind: 'message',
    role: 'assistant',
    blocks: [{ type: 'text', text: 'One room reply' }]
  })
  const accepted = (clientMessageId: string, via: 'start' | 'steer'): AgentJournalSubmission => ({
    clientMessageId,
    fence: 1,
    payloadFingerprint: clientMessageId,
    dispatchState: 'accepted',
    providerItemId: null,
    reason: null,
    submittedAt: 1,
    resolvedAt: 2,
    answeredInTurn: { turnItemId, via }
  })
  const snapshot = {
    items: [opener, turn, steer, tool, reply],
    submissions: [accepted('steer', 'steer'), accepted('open', 'start')]
  }

  const liveItems = createBotGroupJournalIndexer()(snapshot, ['open', 'steer'])
  const savedItems = indexBotGroupJournal(snapshot)
  expect(liveItems('open')).toEqual([opener, turn, steer, tool, reply])
  expect(liveItems('steer')).toEqual([turn])
  expect(savedItems('steer')).toEqual([turn])
  expect(botGroupCompletedText(savedItems('open'))).toBe('One room reply')
  expect(botGroupCompletedText(savedItems('steer'))).toBeNull()
  expect(botGroupTurnOperation(snapshot, turnItemId)).toBe('open')
})

it('reads a turn the agent woke itself in back to the newest turn a message opened', () => {
  const chain = botGroupTurnChain(['room', null, null])
  expect(botGroupTurnOperation(chain, 'turn-2')).toBeNull()
  expect(botGroupLatestOperation(chain, 'turn-2')).toBe('room')
  expect(botGroupLatestOperation(chain, 'turn-0')).toBe('room')
  expect(botGroupLatestOperation(chain, 'missing')).toBeNull()
})

it('stops at the newest opener even when an older one is the room request', () => {
  // The direct send is no room operation, so the member's ownership check refuses it.
  expect(botGroupLatestOperation(botGroupTurnChain(['room', 'direct', null]), 'turn-2')).toBe(
    'direct'
  )
})

it('saves a long reply from a whole character when its 16,000-unit tail starts inside an emoji', () => {
  const chain = botGroupTurnChain(['room'])
  chain.items.push({
    itemId: 'reply',
    sequence: chain.items.length + 1,
    revision: 1,
    observedAt: 1,
    turnScope: { kind: 'turn', turnItemId: 'turn-0' },
    body: {
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: `🟢${'a'.repeat(15_999)}` }]
    }
  })
  expect(botGroupCompletedText(chain.items)).toBe('a'.repeat(15_999))
})

it('splits growing text at confirmed joins in acceptance order across reloads', () => {
  const snapshot = botGroupTurnChain(['open'])
  const opener = snapshot.submissions[0]
  opener.ownerBotId = 'helper'
  const correction = (id: string, sequence: number, length: number): AgentJournalSubmission => ({
    ...opener,
    clientMessageId: `send-${id}`,
    queuedMessageId: id,
    steerIntoTurnItemId: 'turn-0',
    answeredInTurn: { via: 'steer', turnItemId: 'turn-0' },
    botJoin: { sequence, text: { stream: [length] } }
  })
  snapshot.submissions.push(
    correction('last', 8, 6),
    correction('middle', 5, 3),
    { ...correction('refused', 9, 8), dispatchState: 'rejected' },
    { ...correction('queued', 10, 8), dispatchState: 'pending' },
    { ...correction('other', 11, 8), ownerBotId: 'different' }
  )
  snapshot.items.push({
    itemId: 'stream',
    sequence: 3,
    revision: 4,
    observedAt: 7,
    turnScope: { kind: 'turn', turnItemId: 'turn-0' },
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'OneTwoThree' }] }
  })
  for (const journal of [snapshot, structuredClone(snapshot)]) {
    const read = indexBotGroupJournal(journal)
    expect(['open', 'middle', 'last'].map((id) => botGroupCompletedText(read(id)))).toEqual([
      'One',
      'Two',
      'Three'
    ])
    expect(botGroupTurnOperation(journal, 'turn-0')).toBe('last')
    expect(botGroupLatestOperation(journal, 'turn-0')).toBe('last')
    for (const id of ['refused', 'queued', 'other']) {
      expect(botGroupCompletedText(read(id))).toBeNull()
    }
  }
})

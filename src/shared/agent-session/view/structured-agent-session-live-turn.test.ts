import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import type { AgentSessionLatestTurn, AgentSessionSubscribeEvent } from '../agent-session-wire'
import {
  actionablePromptIdsAfterStructuredAgentSessionBatch,
  latestTurnAfterStructuredAgentSessionBatch,
  structuredAgentSessionThinkingSince
} from './structured-agent-session-live-turn'

it('keeps the host facts a streaming window restates unchanged, so views memoized on them hold', () => {
  const latestTurn: AgentSessionLatestTurn = {
    itemId: 'turn',
    observedAt: 1,
    turn: { turnId: 't', state: 'running' }
  }
  const actionablePromptIds = ['prompt']
  const restated: Extract<AgentSessionSubscribeEvent, { type: 'batch' }> = {
    type: 'batch',
    sessionId: 's',
    // Decoded from the wire, so every window carries new objects with the same values.
    latestTurn: structuredClone(latestTurn),
    actionablePromptIds: structuredClone(actionablePromptIds),
    batch: {
      cursor: { epoch: 'e', sequence: 1 },
      items: [],
      removedItemIds: ['gone'],
      submissions: []
    }
  }
  expect(latestTurnAfterStructuredAgentSessionBatch(latestTurn, restated)).toBe(latestTurn)
  expect(actionablePromptIdsAfterStructuredAgentSessionBatch(actionablePromptIds, restated)).toBe(
    actionablePromptIds
  )
})

it('says when the thought the agent is on began, and nothing once it ended or other work came', () => {
  const item = (
    itemId: string,
    observedAt: number,
    body: AgentJournalRenderItem['body']
  ): AgentJournalRenderItem => ({
    itemId,
    observedAt,
    sequence: observedAt,
    revision: 1,
    body
  })
  const thought = (id: string, at: number, state: 'running' | 'completed') =>
    item(id, at, { kind: 'message', role: 'reasoning', state, blocks: [] })
  const latestTurn: AgentSessionLatestTurn = {
    itemId: 'turn',
    observedAt: 1,
    turn: { turnId: 't', state: 'running' }
  }
  const earlier = thought('t1', 10, 'completed')
  const open = thought('t2', 20, 'running')
  expect(structuredAgentSessionThinkingSince({ items: [earlier, open], latestTurn })).toBe(20)
  expect(structuredAgentSessionThinkingSince({ items: [earlier], latestTurn })).toBeNull()
  const call = item('c', 30, {
    kind: 'tool-call',
    name: 'Read',
    callId: 'c',
    input: {},
    state: 'running'
  })
  expect(structuredAgentSessionThinkingSince({ items: [open, call], latestTurn })).toBeNull()
  expect(
    structuredAgentSessionThinkingSince({
      items: [open],
      latestTurn: { ...latestTurn, turn: { turnId: 't', state: 'completed' } }
    })
  ).toBeNull()
})

import { expect, it } from 'vitest'
import type { BotItem, BotItemLinkView } from '../bots/bot-items'
import {
  botItemDispatchIds,
  botItemPrRefs,
  botItemWaitsOnPr,
  deriveKnotportItemColumn,
  deriveKnotportWorkerColumn,
  taskBoardFoldedRows
} from './task-board-knotport'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const item = (patch: Partial<Parameters<typeof deriveKnotportItemColumn>[0]>) =>
  deriveKnotportItemColumn(
    { status: 'planned', closedAt: null, updatedAt: NOW - DAY, waitsOnPr: false, ...patch },
    NOW
  )

it('maps bot item statuses to the board columns', () => {
  expect(item({ status: 'planned' })).toBe('todo')
  expect(item({ status: 'working' })).toBe('in-progress')
  expect(item({ status: 'needs_you' })).toBe('needs-you')
  expect(item({ status: 'waiting' })).toBe('in-progress')
  expect(item({ status: 'waiting', waitsOnPr: true })).toBe('in-review')
  expect(item({ status: 'done', closedAt: NOW - 7 * DAY })).toBe('done')
  expect(item({ status: 'canceled', closedAt: NOW - 2 * DAY })).toBe('done')
  expect(item({ status: 'done', closedAt: NOW - 7 * DAY - 1 })).toBeNull()
  // An older host without a close time falls back to the last update.
  expect(item({ status: 'done', closedAt: null, updatedAt: NOW - 8 * DAY })).toBeNull()
})

it('maps standalone workers by dispatch state and agent state', () => {
  const worker = (patch: Partial<Parameters<typeof deriveKnotportWorkerColumn>[0]>) =>
    deriveKnotportWorkerColumn(
      { dispatchStatus: 'dispatched', agentState: 'working', updatedAt: NOW, ...patch },
      NOW
    )
  expect(worker({ dispatchStatus: 'pending' })).toBe('todo')
  expect(worker({})).toBe('in-progress')
  expect(worker({ dispatchStatus: null, agentState: 'working' })).toBe('in-progress')
  expect(worker({ agentState: 'waiting' })).toBe('needs-you')
  expect(worker({ agentState: 'blocked' })).toBe('needs-you')
  expect(worker({ dispatchStatus: 'completed' })).toBe('done')
  expect(worker({ dispatchStatus: 'failed', updatedAt: NOW - 8 * DAY })).toBeNull()
})

const pr = (ref: string, state: 'open' | 'draft' | 'merged' | 'closed') => ({
  shown: true as const,
  ref,
  number: 1,
  url: '',
  state,
  checks: null,
  review: null,
  checkedAt: null
})
const links: BotItemLinkView[] = [
  { kind: 'pr', ref: 'Acme/Desktop#41', pr: pr('Acme/Desktop#41', 'merged') },
  {
    kind: 'dispatch',
    ref: 'ctx_a',
    latest: 'ctx_b',
    title: null,
    state: 'working',
    host: null,
    startedAt: null,
    settledAt: null,
    report: null,
    pr: pr('acme/relay#7', 'open')
  }
]

it('reads an item’s PRs and Dispatches, and waits on a PR only while one is open', () => {
  expect(botItemPrRefs({ links })).toEqual([
    { ref: 'acme/desktop#41', state: 'merged' },
    { ref: 'acme/relay#7', state: 'open' }
  ])
  expect(botItemDispatchIds({ links })).toEqual(['ctx_a', 'ctx_b'])
  const waiting = (status: BotItem['status'], itemLinks: BotItemLinkView[]) =>
    botItemWaitsOnPr({ status, links: itemLinks })
  expect(waiting('waiting', links)).toBe(true)
  expect(waiting('working', links)).toBe(false)
  expect(waiting('waiting', links.slice(0, 1))).toBe(false)
})

it('folds a PR and a worker an item already shows into that item’s card', () => {
  const folded = taskBoardFoldedRows([
    { key: 'gh-pr-41', prRef: 'acme/desktop#41' },
    { key: 'gh-pr-99', prRef: 'acme/desktop#99' },
    { key: 'item-1', linkedPrRefs: ['acme/desktop#41'], linkedDispatchIds: ['ctx_b'] },
    { key: 'item-2', linkedPrRefs: ['acme/desktop#41'] },
    { key: 'worker-b', dispatchId: 'ctx_b' },
    { key: 'worker-c', dispatchId: 'ctx_c' }
  ])
  expect([...folded]).toEqual([
    ['gh-pr-41', 'item-1'],
    ['worker-b', 'item-1']
  ])
})

import { afterEach, beforeEach, expect, it } from 'vitest'
import { OrchestrationDb } from '../orchestration-db'
import type { SharedBotRunClaim } from './shared-bot-run-store'

const chat = { ownerAccountId: 'acct_owner', conversationId: 'conv_1', botId: 'bot_1' }
const claim = (runId: string, over: Partial<SharedBotRunClaim> = {}): SharedBotRunClaim => ({
  ...chat,
  runId,
  requesterAccountId: 'acct_peer',
  triggerMessageId: `msg_${runId}`,
  triggerSequence: 10,
  kind: 'turn',
  delegationId: null,
  parentRunId: null,
  ...over
})

let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

it('keeps one row a run, with its session, from claim to end', () => {
  db.claimSharedBotRun(claim('r1'), 1_000)
  db.bindSharedBotRunSession('r1', 'session_1')
  expect(db.moveSharedBotRun('r1', 'running', 'progress')).toBe(true)
  expect(db.sharedBotRunInSession('session_1')?.runId).toBe('r1')
  expect(db.openSharedBotRuns(chat.ownerAccountId)).toHaveLength(1)
  expect(db.openSharedBotRuns('acct_other')).toEqual([])

  expect(db.moveSharedBotRun('r1', 'failed', 'ended', { failureCode: 'stalled' })).toBe(true)
  // A late heartbeat answer and a guess change nothing about a run that ended.
  expect(db.moveSharedBotRun('r1', 'running', 'progress')).toBe(false)
  expect(db.moveSharedBotRun('r1', 'ended', 'inferred_end')).toBe(false)
  expect(db.getSharedBotRun('r1')).toMatchObject({ phase: 'failed', failureCode: 'stalled' })
  // A call its turn still makes is known to belong to it.
  expect(db.sharedBotRunInSession('session_1')?.runId).toBe('r1')

  // The server hands the same run out again: it is open once more, still one row and one session.
  db.claimSharedBotRun(claim('r1'), 2_000)
  expect(db.getSharedBotRun('r1')).toMatchObject({
    phase: 'starting',
    failureCode: null,
    sessionId: 'session_1',
    claimedAt: 2_000
  })
})

it('keeps no trace of a run this computer never took on', () => {
  expect(db.moveSharedBotRun('stranger', 'completed', 'ended')).toBe(false)
  db.bindSharedBotRunSession('stranger', 'session_1')
  expect(db.getSharedBotRun('stranger')).toBeNull()
})

it('lets a posted reply stand against a later end', () => {
  db.claimSharedBotRun(claim('r1'))
  db.moveSharedBotRun('r1', 'completed', 'ended', { replySequence: 12 })
  expect(db.moveSharedBotRun('r1', 'canceled', 'ended')).toBe(false)
  expect(db.getSharedBotRun('r1')).toMatchObject({ phase: 'completed', replySequence: 12 })
})

it('names the last run of a session only when it was cut short', () => {
  for (const [id, at] of [
    ['r1', 1_000],
    ['r2', 2_000]
  ] as const) {
    db.claimSharedBotRun(claim(id), at)
    db.bindSharedBotRunSession(id, 'session_1')
    db.moveSharedBotRun(id, id === 'r1' ? 'canceled' : 'completed', 'ended')
  }
  expect(db.sharedBotRunInSession('session_1')).toBeNull()
  db.claimSharedBotRun(claim('r3'), 3_000)
  db.bindSharedBotRunSession('r3', 'session_1')
  db.moveSharedBotRun('r3', 'canceled', 'ended')
  expect(db.sharedBotRunInSession('session_1')?.runId).toBe('r3')
})

it('names no run for a session that several wait in', () => {
  for (const id of ['r1', 'r2']) {
    db.claimSharedBotRun(claim(id))
    db.bindSharedBotRunSession(id, 'session_1')
  }
  expect(db.sharedBotRunInSession('session_1')).toBeNull()
})

it('remembers only answered requests of the same owner, chat and bot, whoever asked', () => {
  const answered = (id: string, sequence: number, over: Partial<SharedBotRunClaim> = {}) => {
    db.claimSharedBotRun(claim(id, { triggerSequence: sequence, ...over }))
    db.moveSharedBotRun(id, 'completed', 'ended', { replySequence: sequence + 1 })
  }
  answered('mine', 2, { requesterAccountId: 'acct_owner' })
  answered('peer', 4)
  answered('recent', 20)
  answered('talk', 5, { kind: 'discussion' })
  answered('shop', 6, { kind: 'commerce' })
  answered('elsewhere', 7, { conversationId: 'conv_2' })
  answered('other-bot', 8, { botId: 'bot_2' })
  answered('other-owner', 9, { ownerAccountId: 'acct_other' })
  db.claimSharedBotRun(claim('quiet', { triggerSequence: 3 }))
  db.moveSharedBotRun('quiet', 'quiet', 'ended')
  expect(db.answeredSharedBotTurns(chat, 20, 12).map(({ runId }) => runId)).toEqual([
    'peer',
    'mine'
  ])
  expect(db.answeredSharedBotTurns(chat, 20, 1).map(({ runId }) => runId)).toEqual(['peer'])
})

it('ties a delegation to the work that sent it, once', () => {
  db.claimSharedBotRun(claim('r1'))
  db.recordSharedDelegationParent('del_1', { runId: 'r1', itemUid: 'r1' })
  db.recordSharedDelegationParent('del_1', { runId: 'r2' })
  expect(db.sharedDelegationParent('del_1')).toMatchObject({ run: { runId: 'r1' }, itemUid: 'r1' })
  // Sent from the bot's own chat, it has an item and no shared run.
  db.recordSharedDelegationParent('del_2', { itemUid: 'home-item' })
  expect(db.sharedDelegationParent('del_2')).toEqual({ run: null, itemUid: 'home-item' })
  expect(db.sharedDelegationParent('del_3')).toBeNull()
})

it('drops news older than the version it has, and keeps a parent it once knew', () => {
  db.claimSharedBotRun(claim('r1', { version: 4, parentRunId: 'r0' }))
  expect(db.moveSharedBotRun('r1', 'canceled', 'ended', { version: 3 })).toBe(false)
  expect(db.moveSharedBotRun('r1', 'running', 'progress', { version: 5 })).toBe(true)
  db.claimSharedBotRun(claim('r1', { version: 7 }))
  expect(db.getSharedBotRun('r1')).toMatchObject({ version: 7, parentRunId: 'r0' })
})

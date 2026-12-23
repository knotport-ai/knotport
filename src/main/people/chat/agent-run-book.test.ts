import { expect, it, vi } from 'vitest'
import type { ActiveAgentRunView } from '../../../shared/conversations/chat-view'
import { BotIdSchema, ConversationIdSchema } from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { AgentRunBook } from './agent-run-book'

const CONV = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT = BotIdSchema.parse('bot_research')
const run = (state: ActiveAgentRunView['state']): ActiveAgentRunView => ({
  runId: 'run_1',
  conversationId: CONV,
  botId: BOT,
  ownerAccountId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
  state,
  startedAt: 1,
  stepLabel: null,
  leaseExpiresAt: null
})
const ended = {
  runId: 'run_1',
  botId: BOT,
  outcome: 'canceled' as const,
  replyMessageId: null,
  triggerMessageId: null
}

it('shows a run as open or ended, never both', () => {
  const book = new AgentRunBook(vi.fn())
  book.upsertRun(run('working'), 'claimed')
  book.recordEndedRun(CONV, ended)
  expect([book.activeIn(CONV).length, book.endedIn(CONV).length]).toEqual([0, 1])
  // A late heartbeat answer does not bring it back; the server queueing it again does.
  expect(book.upsertRun(run('working'), 'progress')).toBeNull()
  book.upsertRun(run('queued'), 'queued')
  expect([book.activeIn(CONV).length, book.endedIn(CONV).length]).toEqual([1, 0])
  book.clear()
})

it('drops news older than the version it has, whatever kind it is', () => {
  const book = new AgentRunBook(vi.fn())
  book.upsertRun(run('working'), 'claimed', 5)
  expect(book.recordEndedRun(CONV, ended, 'ended', 4)).toBeNull()
  expect(book.upsertRun(run('queued'), 'queued', 4)).toBeNull()
  expect(book.get(CONV, 'run_1')?.state).toBe('working')
  // News without a version, as from an older server, still counts and keeps the one known.
  book.upsertRun(run('offline'), 'progress')
  expect(book.recordEndedRun(CONV, ended, 'ended', 4)).toBeNull()
  expect(book.recordEndedRun(CONV, ended, 'ended', 6)).toBe(CONV)
  book.clear()
})

import { beforeEach, expect, it, vi } from 'vitest'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { StructuredAgentSessionRequestFailure } from '../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { BotItemHandling } from './bot-item-handling'
import { botSessionHooks } from './bot-turn-ended'

vi.mock('./bot-group-runtime', () => ({
  botGroupRoomOfSession: vi.fn(() => null),
  isPeopleBotSession: vi.fn(() => false),
  markBotGroupRoomUnread: vi.fn()
}))
vi.mock('./bot-group-latest', () => ({ noteBotGroupMemberReply: vi.fn(async () => {}) }))
vi.mock('../providers/failover/request-provider-failover', () => ({
  failOverBotRequest: vi.fn(async () => {})
}))
vi.mock('../runtime/rpc/methods/orchestration/messaging/bot-request-outcome', () => ({
  settleBotRequestFailure: vi.fn(async () => {}),
  settleBotRequestTurn: vi.fn(async () => {})
}))

const handling = {
  turnEnded: vi.fn<BotItemHandling['turnEnded']>(),
  failed: vi.fn<BotItemHandling['failed']>()
}
const messages = new Map<string, { read: number }>()
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hooks under test read only the bot list, item handling and orchestration messages supplied here; group rooms, failover and request settlement are mocked.
const runtime = {
  bots: { list: () => [] },
  botItems: { handling },
  getOrchestrationDb: () => ({ getMessageById: (id: string) => messages.get(id) ?? null })
} as unknown as KnotportRuntimeService

beforeEach(() => {
  vi.clearAllMocks()
  messages.clear()
})

it('tells item handling when a turn of a chat ended, however it ended', () => {
  botSessionHooks(runtime).turnReplied('chat-1', 'turn-1')
  expect(handling.turnEnded).toHaveBeenCalledWith('chat-1', expect.any(Function))
  const read = handling.turnEnded.mock.calls[0]![1]!
  messages.set('msg_item_e4', { read: 1 })
  messages.set('msg_item_e5', { read: 0 })
  expect([read('msg_item_e4'), read('msg_item_e5')]).toEqual([true, false])
  // One that is not there is no unread one.
  expect(read('msg_item_e6')).toBeNull()
})

it.each(['turn', 'refused-send'] as const)(
  'tells item handling when a %s request of a chat failed',
  (kind) => {
    const failure: StructuredAgentSessionRequestFailure = {
      sessionId: 'chat-1',
      agent: 'codex',
      kind,
      id: 'request-1',
      outcome: 'interruption',
      read: async () => undefined
    }
    botSessionHooks(runtime).requestFailed(failure)
    expect(handling.failed).toHaveBeenCalledWith('chat-1')
  }
)

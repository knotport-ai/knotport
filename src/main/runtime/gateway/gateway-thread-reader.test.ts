import { expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { makeTestBot } from '../../bots/bot.test-fixture'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { readGatewayThread } from './gateway-thread-reader'

const host = vi.hoisted(() => ({
  dispatch: vi.fn(),
  currentWork: vi.fn(),
  record: vi.fn(),
  allowed: vi.fn(() => true)
}))
vi.mock('../rpc/dispatcher', () => ({
  RpcDispatcher: class {
    dispatch = host.dispatch
  }
}))
vi.mock('../rpc/methods/structured-sessions/structured-agent-session', () => ({
  STRUCTURED_AGENT_SESSION_METHODS: [{ name: 'agentSession.history' }]
}))
vi.mock('../rpc/methods/bots-attachments-owner', () => ({
  projectPairedHistory: (_id: string, page: unknown) => Promise.resolve(page)
}))
vi.mock('../orchestration/addressing/session-lineage/structured-session-lineage', () => ({
  readAgentSessionRecordStore: () => ({ getRecord: host.record })
}))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host
}))
vi.mock('./gateway-bot-chat-access', () => ({
  gatewayMayMessageBotChat: host.allowed
}))

const conversationId = 'conversation'
const turnItemId = 'turn'
const emptyWindow = { oldest: null, newest: null, nextCursor: { epoch: 'epoch', sequence: 0 } }
const item = (
  itemId: string,
  body: AgentJournalRenderItem['body'],
  scope = turnItemId
): AgentJournalRenderItem => ({
  itemId,
  observedAt: 20,
  sequence: 1,
  revision: 1,
  turnScope: { kind: 'turn', turnItemId: scope },
  body
})

function fixture() {
  const bot = makeTestBot()
  host.record.mockReturnValue({ location: { workspaceId: `folder:${bot.folderWorkspaceId}` } })
  host.currentWork.mockReset()
  host.dispatch.mockReset()
  const runtime = { bots: { list: () => [bot], enabled: () => true } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the thread only uses the bot list; the session store and RPC dispatch are mocked above.
  return () => readGatewayThread(runtime as KnotportRuntimeService, conversationId, 20, () => true)
}

it('projects the active turn and its sanitized step with queue metadata from one history call', async () => {
  const read = fixture()
  const turn = item(turnItemId, {
    kind: 'turn',
    turnId: 'provider',
    state: 'running',
    startedAt: 12
  })
  const shell = {
    kind: 'tool-call',
    name: 'bash /private/command',
    input: {},
    state: 'running'
  } as const
  host.currentWork.mockResolvedValue({
    activeTurn: () => ({ item: turn, turnId: 'provider' }),
    cursor: { epoch: 'epoch' }
  })
  const queue = (messageId: string, source: object = {}, text = 'Please review') => ({
    messageId,
    position: 2,
    state: 'returned',
    paused: true,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }], ...source }
  })
  host.dispatch.mockResolvedValue({
    ok: true,
    result: {
      ok: false,
      page: {
        sessionId: conversationId,
        items: [
          turn,
          item('tool', shell),
          item('other-tool', { ...shell, name: 'read_file' }, 'another-turn')
        ],
        queuedMessages: [
          queue('mail', { from: {} }),
          queue('work', { orchestration: {} }),
          queue('start', { agentStart: true }),
          queue('legacy', {}, 'NO_REPLY'),
          queue('visible')
        ],
        queuePause: {},
        fence: 8,
        window: emptyWindow,
        hasOlder: false
      }
    }
  })
  expect(await read()).toMatchObject({
    botTurnEpoch: 'epoch',
    steerIntoTurnItemId: turnItemId,
    running: true,
    activeTurn: { itemId: turnItemId, startedAt: 12, stepLabel: 'Running checks' },
    messages: [],
    queuedMessages: [
      { id: 'visible', text: 'Please review', position: 2, state: 'returned', paused: true }
    ],
    queuePaused: true,
    fence: 8
  })
  expect(host.dispatch).toHaveBeenCalledTimes(1)
})

it('retains compact tool counts when a settled turn row falls outside the history page', async () => {
  const read = fixture()
  host.currentWork.mockResolvedValue(null)
  host.dispatch.mockResolvedValue({
    ok: true,
    result: {
      sessionId: conversationId,
      items: ['one', 'two', 'three'].map((id) =>
        item(id, { kind: 'tool-call', name: 'read', input: {}, state: 'completed' })
      ),
      latestTurn: {
        itemId: turnItemId,
        observedAt: 20,
        turn: { turnId: 'provider', state: 'completed', outcome: 'success', durationMs: 5000 }
      },
      queuedMessages: null,
      queuePause: null,
      fence: 0,
      window: emptyWindow,
      hasOlder: false
    }
  })
  const thread = await read()
  expect(thread).toMatchObject({
    running: false,
    messages: [{ kind: 'work', text: 'Worked for 5s', detail: '3 tool calls' }],
    queuedMessages: [],
    queuePaused: false
  })
  expect(thread).not.toHaveProperty('activeTurn')
  expect(thread).not.toHaveProperty('fence')
  expect(thread.hasOlderHistory).toBe(false)
  expect(thread).not.toHaveProperty('oldestHistoryCursor')
  expect(host.dispatch).toHaveBeenCalledTimes(1)
})

it('says older history exists when tool calls fill most of a 40-entry page', async () => {
  const read = fixture()
  host.currentWork.mockResolvedValue(null)
  const oldest = { epoch: 'epoch', sequence: 61 }
  const newest = { epoch: 'epoch', sequence: 100 }
  // Eight turns' worth of one visible message followed by four tool calls.
  const items = Array.from({ length: 40 }, (_, index) =>
    index % 5 === 0
      ? item(
          `message-${index}`,
          {
            kind: 'message',
            role: index % 2 === 0 ? 'user' : 'assistant',
            blocks: [{ type: 'text', text: `Message ${index}` }]
          },
          `turn-${index}`
        )
      : item(`tool-${index}`, { kind: 'tool-call', name: 'read', input: {}, state: 'completed' })
  )
  expect(items.filter(({ body }) => body.kind === 'tool-call')).toHaveLength(32)
  host.dispatch.mockResolvedValue({
    ok: true,
    result: {
      sessionId: conversationId,
      items,
      window: { oldest, newest, nextCursor: oldest },
      hasOlder: true,
      hasNewer: false
    }
  })
  const thread = await read()
  expect(thread.messages).toHaveLength(8)
  expect(thread).toMatchObject({ hasOlderHistory: true, oldestHistoryCursor: oldest })
})

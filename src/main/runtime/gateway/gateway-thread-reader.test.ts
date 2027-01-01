import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  workerReportNoteBody,
  workerReportNoteClientMessageId,
  type WorkerReportNote
} from '../../../shared/bots/bot-worker-report-note'
import { makeTestBot } from '../../bots/bot.test-fixture'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { GatewayThreadRequest } from '../../../shared/gateway/gateway-network-v1'
import {
  CHIEF,
  goalCardsThread,
  hostEntry,
  planEntry,
  rollupEntry
} from './gateway-goal-cards.test-fixture'
import { GatewayNetworkRefusal } from './gateway-network-error'
import { readGatewayThread, type GatewayThread } from './gateway-thread-reader'
import { visibleThreadRows } from './gateway-visible-thread'

const host = vi.hoisted(() => ({
  dispatch: vi.fn(),
  currentWork: vi.fn(),
  record: vi.fn(),
  journalReads: vi.fn(),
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

describe("a worker's report its bot never passed on", () => {
  const note: WorkerReportNote = {
    messageId: 'msg_1',
    worker: 'Paper check',
    agent: 'codex',
    outcome: 'finished',
    report: [
      'Paper checked',
      'Two sections are over length:\n\n- **4.2** by 11 lines\n- 5.1 by 4 lines',
      'See [the marked copy](/Users/me/papers/marked.pdf) and https://example.com/paper.',
      '`/Users/me/papers/report.md`'
    ].join('\n\n'),
    at: 15
  }

  /** What a phone gets of a chat whose worker's report Knotport posted, between two replies. */
  async function thread(over: Partial<WorkerReportNote> = {}, shortened?: true) {
    const read = fixture()
    host.currentWork.mockResolvedValue(null)
    const says = (text: string): AgentJournalRenderItem['body'] => ({
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text }]
    })
    const posted = { ...note, ...over }
    const page = {
      sessionId: conversationId,
      items: [
        item('before', says('A worker is on it.')),
        {
          ...hostEntry(
            workerReportNoteClientMessageId(posted.messageId),
            workerReportNoteBody(posted)
          ),
          ...(shortened ? { shortened } : {})
        },
        item('after', says('Lunch is at noon.'), 'later')
      ],
      window: emptyWindow,
      hasOlder: false
    }
    host.dispatch.mockResolvedValue({ ok: true, result: JSON.parse(JSON.stringify(page)) })
    const { messages }: GatewayThread = JSON.parse(JSON.stringify(await read()))
    expect(messages.map(({ id }) => id)).toEqual(['before', page.items[1]!.itemId, 'after'])
    return messages[1]!
  }

  it('is there whole, with its lines, links and file paths', async () => {
    expect(await thread()).toEqual({
      id: expect.any(String),
      at: 10,
      role: 'assistant',
      kind: 'bot_reply',
      text: `Report from Paper check · finished\n\n${note.report}`
    })
  })

  it('says when the worker could not finish, and why', async () => {
    const { text } = await thread({
      outcome: 'couldNotFinish',
      report: 'Could not open the paper\n\nThe link asks for a password.\nTried it twice.'
    })
    expect(text).toBe(
      "Report from Paper check · couldn't finish\n\nCould not open the paper\n\nThe link asks for a password.\nTried it twice."
    )
  })

  it('keeps all the chat holds of a long one, and says it was longer', async () => {
    const long = await thread({ report: `Checked\n\n${'文'.repeat(20_000)}` })
    expect(long.text).toHaveLength('Report from Paper check · finished\n\n'.length + 8_000)
    expect(long).toMatchObject({ cut: true })
    const fits = await thread({ report: '文'.repeat(8_000) })
    expect(fits.text).toHaveLength('Report from Paper check · finished\n\n'.length + 8_000)
    expect(fits).not.toHaveProperty('cut')
  })

  it('keeps one that speaks of agents’ mail', async () => {
    const mail = 'Fixed the retry\n\nA rejected worker_done no longer loses its verdictPath.'
    expect((await thread({ report: mail })).text).toContain(mail)
  })

  it('says when this computer sent less than it holds', async () => {
    expect(await thread({}, true)).toMatchObject({ cut: true })
  })

  it('is taken only from the line Knotport wrote for it', () => {
    const body = workerReportNoteBody(note)
    const own = hostEntry(workerReportNoteClientMessageId(note.messageId), body)
    expect(visibleThreadRows([own])).toHaveLength(1)
    for (const other of [
      { ...own, itemId: 'other' },
      { ...own, agentId: 'helper' },
      { ...own, body: { ...body, presentation: 'other' } },
      { ...own, body: { ...body, workerReport: { ...note, outcome: 'other' } } }
    ]) {
      expect(visibleThreadRows([other])).toEqual([])
    }
  })
})

describe('a phone that asks for goal cards', () => {
  const { request, response, legacyRequest, legacyResponse, history } = goalCardsThread

  /** The Superagent's chat with this page, read as the phone's request says. */
  function chat(page: Record<string, unknown> = history) {
    fixture()
    host.allowed.mockReset().mockReturnValue(true)
    host.currentWork.mockResolvedValue(null)
    host.dispatch.mockImplementation(async () => ({ ok: true, result: structuredClone(page) }))
    const bot = makeTestBot({ id: CHIEF, name: 'Chief', chatSessionId: request.conversationId })
    const runtime = { bots: { list: () => [bot], enabled: () => true } }
    return (
      { conversationId: id, limit, ...asks }: Partial<GatewayThreadRequest> = request,
      isCurrentOwner = () => true
    ) =>
      readGatewayThread(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the thread only uses the bot list; the session store and RPC dispatch are mocked above.
        runtime as KnotportRuntimeService,
        id ?? request.conversationId,
        limit ?? 40,
        isCurrentOwner,
        asks
      )
  }
  const page = (...items: AgentJournalRenderItem[]) => ({ ...history, items })

  it('gets them in place, and is told that this computer sends them', async () => {
    const thread = await chat()()
    expect(JSON.parse(JSON.stringify(thread))).toEqual(response)
    expect(host.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { sessionId: request.conversationId, direction: 'tail', limit: request.limit }
      }),
      expect.anything()
    )
  })

  it('leaves one that did not ask the answer it always had, to the byte', async () => {
    const thread = await chat()(legacyRequest)
    expect(JSON.stringify(thread)).toBe(JSON.stringify(legacyResponse))
    expect(thread).not.toHaveProperty('goalCardsVersion')
    expect(JSON.stringify(thread.messages)).not.toMatch(/"kind":"goal_/)
  })

  it('differs from that answer by its cards alone, but for the updates they part', async () => {
    const told = (thread: typeof response) =>
      thread.messages.filter(({ kind }) => !/^goal_|^update_group$/.test(kind))
    expect(told(response)).toEqual(told(legacyResponse))
    const { messages: _cards, goalCardsVersion: _version, ...rest } = response
    const { messages: _rows, ...before } = legacyResponse
    expect(rest).toEqual(before)
  })

  it('is told so on a page without any', async () => {
    const thread = await chat(page())()
    expect(thread).toMatchObject({ goalCardsVersion: 1, messages: [] })
  })

  it('keeps the cursor of a page that starts at a card', async () => {
    const oldest = { epoch: 'epoch-1', sequence: 41 }
    const first = { ...rollupEntry(), sequence: oldest.sequence }
    expect(await chat(page(first, planEntry()))()).toMatchObject({
      hasOlderHistory: true,
      oldestHistoryCursor: oldest,
      messages: [{ id: first.itemId }, { id: planEntry().itemId }]
    })
  })

  it('gets no card of another bot, whoever wrote it here', async () => {
    const other = page(planEntry({ botId: 'bot-docs' }), rollupEntry({ botId: 'bot-docs' }))
    expect((await chat(other)()).messages).toEqual([])
  })

  describe('in a fork', () => {
    const { conversationId, childBoundary, history: copied, messages } = goalCardsThread.forked
    const reply = copied.items.find(({ itemId }) => itemId === 'fork-reply-1')!
    const own = copied.items.at(-1)!
    const item = vi.fn()
    beforeEach(() => {
      item.mockReset().mockResolvedValue(reply)
      host.journalReads.mockReset().mockResolvedValue({ item })
    })

    /** What a phone gets of a page of the fork, whose copy ends at `boundary`. */
    async function fork(items: AgentJournalRenderItem[], boundary = childBoundary) {
      const read = chat({ ...copied, items })
      host.record.mockReturnValue({
        ...host.record(),
        forkedFrom: { sessionId: request.conversationId, itemId: 'reply', childBoundary: boundary }
      })
      return (await read({ ...request, conversationId })).messages
    }
    const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

    it('gets the cards written there, not the copies it started with', async () => {
      expect(await fork(copied.items)).toEqual(messages)
      expect(host.journalReads).not.toHaveBeenCalled()
    })

    it('tells them apart on a page without the end of the copy', async () => {
      const copy = { ...planEntry(), sequence: reply.sequence - 1 }
      expect(idsOf(await fork([copy, own]))).toEqual([own.itemId])
      expect(host.journalReads).toHaveBeenCalledWith(conversationId)
      expect(item).toHaveBeenCalledWith(reply.itemId)
    })

    it('gets no copy of a card that was the last thing in the chat', async () => {
      const copy = planEntry({}, 5)
      const rows = await fork([copy, own], { kind: 'item', itemId: copy.itemId })
      expect(idsOf(rows)).toEqual([own.itemId])
    })

    it('gets the chat without a card when the end of the copy can’t be found', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const later = { ...reply, itemId: 'later', sequence: own.sequence + 1 }
      item.mockResolvedValue(null)
      expect(idsOf(await fork([own, later]))).toEqual(['later'])
      host.journalReads.mockRejectedValue(new Error('closed'))
      expect(idsOf(await fork([own, later]))).toEqual(['later'])
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })

    it('gets no card of one that is deleted while it is read', async () => {
      const read = chat(copied)
      host.record.mockReturnValue({ ...host.record(), forkedFrom: { childBoundary } })
      host.dispatch.mockImplementation(async () => {
        host.record.mockReturnValue(undefined)
        return { ok: true, result: structuredClone(copied) }
      })
      // The phone may still read, and the page it is answered from was read before the chat went.
      const isCurrentOwner = vi.fn(() => true)
      const thread = await read({ ...request, conversationId }, isCurrentOwner)
      expect(isCurrentOwner).toHaveBeenCalled()
      expect(host.record.mock.results.at(-1)!.value).toBeUndefined()
      expect(idsOf(thread.messages)).toEqual([reply.itemId])
      expect(JSON.stringify(thread)).not.toMatch(/goal_|goalPlan"|goalRollup"/)
    })

    it('gets every card of one that was copied with nothing', async () => {
      const rows = await fork([planEntry(), own], { kind: 'start' })
      expect(idsOf(rows)).toEqual([planEntry().itemId, own.itemId])
    })
  })

  it('gets nothing of a chat that is not the owner’s with that bot', async () => {
    const read = chat()
    host.allowed.mockReturnValue(false)
    await expect(read()).rejects.toThrow(GatewayNetworkRefusal)
    host.allowed.mockReturnValue(true)
    host.record.mockReturnValue({ location: { workspaceId: 'folder:of-no-bot' } })
    await expect(read()).rejects.toThrow(GatewayNetworkRefusal)
    expect(host.dispatch).not.toHaveBeenCalled()
  })

  it('gets nothing once its grant is taken back while the chat is read', async () => {
    let granted = true
    const read = chat()
    host.dispatch.mockImplementation(async () => {
      granted = false
      return { ok: true, result: history }
    })
    await expect(read(request, () => granted)).rejects.toThrow(GatewayNetworkRefusal)
    expect(host.dispatch).toHaveBeenCalledTimes(1)
  })
})

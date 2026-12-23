import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActiveAgentRunListEntry } from '../../../shared/conversations/agent-run-wire'
import { CHAT_IPC_CHANNELS } from '../../../shared/conversations/chat-channels'
import type { ActiveAgentRunView } from '../../../shared/conversations/chat-view'
import { registerChatHandlers } from '../../ipc/chat'
import { inProcessWorker } from '../../worker-threads/in-process-worker.test-fixture'
import { ChatService } from './chat-service'
import { ChatServiceAgentRunBridge } from './chat-service-agent-runs'
import { botFor, FakeChatCloud } from './chat-service-cloud.test-fixture'
import { FakeRealtimeSocket } from './chat-service-socket.test-fixture'
import { ChatStoreWorkerClient } from './chat-store-worker-client'
import { AVA, BEN, CONV_ID, makeServerMessage } from './chat-store-test-fixtures'
import { chatSyncClient, type ChatSyncClient } from './chat-sync-client'
import {
  closeAllChatWorkerStores,
  handleChatStoreWorkerRequest
} from './people-chat-store-worker-entry'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))

const RUN = '0193a5e1-1b20-7000-9c01-000000000101'
const OTHER = '0193a5e1-1b20-7000-9c01-000000000102'
const ACTIVE_PATH = `/v1/cloud/conversations/${CONV_ID}/agent-runs`
const trigger = makeServerMessage(1, AVA, 'plan it').id

const listed = (
  runId: string,
  overrides: Partial<ActiveAgentRunListEntry> = {}
): ActiveAgentRunListEntry => ({
  run_id: runId,
  conversation_id: CONV_ID,
  trigger_message_id: trigger,
  delegation_id: null,
  bot_id: botFor(BEN),
  owner_account_id: BEN,
  requester_account_id: AVA,
  trigger_kind: 'mention',
  status: 'working',
  step_label: 'Reading files',
  lease_expires_at: new Date(Date.now() + 45_000).toISOString(),
  deadline_at: null,
  started_at: '2026-12-07T22:05:00Z',
  created_at: '2026-12-07T22:05:00Z',
  updated_at: null,
  queue_order: null,
  ...overrides
})

describe('the runs a chat shows, checked against the server', () => {
  const closers: (() => void)[] = []
  /** What the server lists, or how it refuses. */
  let answer: () => Response | Promise<Response>
  let cancelAnswer: () => Response
  let reads: string[]
  let cancels: string[]
  let cancelBodies: unknown[]
  let cloud: FakeChatCloud
  let chat: ChatService
  let client: ChatSyncClient
  let clock: number
  const handlers = new Map<string, (event: unknown, raw: unknown) => unknown>()

  const list = (...runs: ActiveAgentRunListEntry[]) => {
    answer = () => Response.json({ runs })
  }
  const refusal = (status: number, code: string) => Response.json({ error: { code } }, { status })
  const shown = (): readonly ActiveAgentRunView[] => {
    const snapshot = chat.snapshot()
    return snapshot.status === 'ready'
      ? (snapshot.activeAgentRunsByConversation?.[CONV_ID] ?? [])
      : []
  }
  const progress = (runId: string, leaseExpiresAt: string | null = null) =>
    chat.agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.progress',
      progress: {
        run_id: runId,
        conversation_id: CONV_ID,
        bot_id: botFor(BEN),
        owner_account_id: BEN,
        trigger_message_id: trigger,
        delegation_id: null,
        state: 'working',
        started_at: '2026-12-07T22:05:00Z',
        step_label: 'Reading files',
        lease_expires_at: leaseExpiresAt
      }
    })
  const invoke = (channel: string, raw: unknown) => Promise.resolve(handlers.get(channel)!({}, raw))
  const connected = () => {
    const snapshot = chat.snapshot()
    return snapshot.status === 'ready' && snapshot.realtimeConnected
  }

  beforeEach(async () => {
    reads = []
    cancels = []
    cancelBodies = []
    clock = 1_000_000
    list()
    cancelAnswer = () => refusal(404, 'RUN_NOT_FOUND')
    cloud = new FakeChatCloud('group')
    client = chatSyncClient(async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname === ACTIVE_PATH) {
        reads.push(url.search)
        return answer()
      }
      if (url.pathname.endsWith('/cancel')) {
        cancels.push(`${init?.method} ${url.pathname}`)
        cancelBodies.push(JSON.parse(String(init?.body)))
        return cancelAnswer()
      }
      return cloud.fetch(input, init)
    })
    const stores = new ChatStoreWorkerClient(inProcessWorker(handleChatStoreWorkerRequest).factory)
    closers.push(() => stores.dispose())
    chat = new ChatService({
      client,
      account: () => AVA,
      withAuth: async (call) => ({
        status: 'ok',
        value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: AVA })
      }),
      openStore: (account) => stores.open(account, ':memory:'),
      onChanged: () => {},
      now: () => clock,
      socketFactory: () => {
        const socket = new FakeRealtimeSocket()
        cloud.sockets.set(AVA, socket)
        queueMicrotask(() => socket.open())
        return socket
      },
      pollMs: 60_000
    })
    const ipc = {
      handle: (channel: string, listener: (event: unknown, raw: unknown) => unknown) =>
        handlers.set(channel, listener)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: registration only calls `handle`.
    registerChatHandlers(chat, ipc as never)
    chat.accountChanged()
    closers.push(() => chat.close())
    await vi.waitFor(() => {
      expect(connected()).toBe(true)
      expect(reads.length).toBeGreaterThan(0)
    })
    await chat.runControl.refresh(CONV_ID)
    reads.length = 0
  })
  afterEach(() => {
    closers
      .splice(0)
      .toReversed()
      .forEach((close) => close())
    closeAllChatWorkerStores()
    handlers.clear()
  })

  it('asks for the open runs only, and shows what it is told', async () => {
    list(listed(RUN, { delegation_id: OTHER }))
    await chat.runControl.refresh(CONV_ID)
    expect(reads).toEqual(['?state=active'])
    expect(shown()).toMatchObject([
      {
        runId: RUN,
        state: 'working',
        stepLabel: 'Reading files',
        requesterAccountId: AVA,
        delegationId: OTHER
      }
    ])
    expect(shown()[0]!.leaseExpiresAt).toBeGreaterThan(Date.now())
  })

  it('drops a run that ended unheard when the chat is opened, once per opening', async () => {
    list(listed(RUN))
    await chat.runControl.refresh(CONV_ID)
    expect(shown().map(({ runId }) => runId)).toEqual([RUN])
    list()
    clock += 60_000
    reads.length = 0
    const open = () => invoke(CHAT_IPC_CHANNELS.groupHistory, { conversationId: CONV_ID })
    await open()
    await vi.waitFor(() => expect(shown()).toEqual([]))
    await open()
    expect(reads).toHaveLength(1)
  })

  it('drops it when the connection comes back', async () => {
    list(listed(RUN))
    await chat.runControl.refresh(CONV_ID)
    expect(shown()).toHaveLength(1)
    list()
    cloud.sockets.get(AVA)!.close(1006)
    await vi.waitFor(() => expect(shown()).toEqual([]), { timeout: 10_000 })
  })

  it('keeps a run that was first heard of while the list was on its way', async () => {
    let send: (response: Response) => void = () => {}
    answer = () => new Promise((resolve) => (send = resolve))
    const read = chat.runControl.refresh(CONV_ID)
    await vi.waitFor(() => expect(reads).toHaveLength(1))
    progress(OTHER)
    send(Response.json({ runs: [] }))
    await read
    expect(shown().map(({ runId }) => runId)).toEqual([OTHER])
  })

  it('leaves the runs alone where the server cannot list them, and asks no more', async () => {
    progress(OTHER)
    await vi.waitFor(() => expect(reads).toHaveLength(1))
    await chat.runControl.refresh(CONV_ID)
    progress(OTHER)
    answer = () => new Response('not found', { status: 404 })
    await chat.runControl.refresh(CONV_ID)
    const asked = reads.length
    await chat.runControl.refresh(CONV_ID)
    expect(reads).toHaveLength(asked)
    expect(shown().map(({ runId }) => runId)).toEqual([OTHER])
  })

  it('stops a run through the chat bridge', async () => {
    list(listed(RUN))
    await chat.runControl.refresh(CONV_ID)
    cancelAnswer = () =>
      Response.json({
        run: {
          ...listed(RUN),
          state: 'canceled',
          frozen_identity: {
            ...listed(RUN),
            trigger_message_sequence: 1,
            is_owner_request: false
          }
        }
      })
    await expect(
      invoke(CHAT_IPC_CHANNELS.cancelAgentRun, { conversationId: CONV_ID, runId: RUN })
    ).resolves.toEqual({ ok: true, value: undefined })
    expect(cancels).toEqual([`POST /v1/cloud/agent-runs/${RUN}/cancel`])
    expect(cancelBodies).toEqual([{ include_children: true }])
    expect(shown()).toEqual([])
    await expect(async () =>
      invoke(CHAT_IPC_CHANNELS.cancelAgentRun, { conversationId: CONV_ID, runId: '../x' })
    ).rejects.toThrow()
  })

  it('stops the runs a run handed on, even when that run itself has ended', async () => {
    list(listed(RUN), listed(OTHER))
    await chat.runControl.refresh(CONV_ID)
    const snapshot = (runId: string, state: string) => ({
      ...listed(runId),
      state,
      frozen_identity: {
        ...listed(runId),
        trigger_message_sequence: 1,
        is_owner_request: false
      }
    })
    cancelAnswer = () =>
      Response.json({ run: snapshot(RUN, 'quiet'), canceled_child_run_ids: [OTHER] })
    await expect(
      invoke(CHAT_IPC_CHANNELS.cancelAgentRun, { conversationId: CONV_ID, runId: RUN })
    ).resolves.toEqual({ ok: true, value: undefined })
    expect(cancelBodies).toEqual([{ include_children: true }])
    expect(shown().map(({ runId }) => runId)).toEqual([OTHER])
    // The server tells of each stopped child in an event of its own.
    chat.agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.canceled',
      canceled: {
        run_id: OTHER,
        conversation_id: CONV_ID,
        bot_id: botFor(BEN),
        owner_account_id: BEN,
        trigger_message_id: trigger,
        delegation_id: null,
        canceled_by_account_id: AVA,
        cancel_code: 'stopped',
        canceled_at: '2026-12-07T22:06:00Z'
      }
    })
    expect(shown()).toEqual([])
  })

  it('stops one run alone where nothing asks for the runs below it', async () => {
    cancelAnswer = () => refusal(404, 'RUN_NOT_FOUND')
    await expect(
      client.cancelAgentRun({ baseUrl: 'http://127.0.0.1:27081', accessToken: AVA }, { runId: RUN })
    ).rejects.toThrow()
    expect(cancelBodies).toEqual([{}])
  })

  it('counts a run that had already ended as stopped, and says when it may not be', async () => {
    const stop = () =>
      invoke(CHAT_IPC_CHANNELS.cancelAgentRun, { conversationId: CONV_ID, runId: RUN })
    list(listed(RUN))
    await chat.runControl.refresh(CONV_ID)
    cancelAnswer = () => refusal(403, 'FORBIDDEN')
    await expect(stop()).resolves.toMatchObject({ ok: false, error: { kind: 'refused' } })
    expect(shown()).toHaveLength(1)

    list()
    cancelAnswer = () => refusal(404, 'RUN_NOT_FOUND')
    await expect(stop()).resolves.toMatchObject({ ok: true })
    expect(shown()).toEqual([])
  })
})

describe('a lease that lapses', () => {
  it('is kept from events, and its run reads as offline rather than working for good', () => {
    vi.useFakeTimers()
    try {
      const bridge = new ChatServiceAgentRunBridge(() => null)
      const run = () => bridge.snapshotActiveRuns()[CONV_ID]?.[0]
      const renew = () =>
        bridge.dispatchAgentRunEvent({
          kind: 'agent_run.progress',
          progress: {
            run_id: RUN,
            conversation_id: CONV_ID,
            bot_id: botFor(BEN),
            owner_account_id: BEN,
            trigger_message_id: null,
            delegation_id: null,
            state: 'working',
            started_at: null,
            step_label: 'Working',
            lease_expires_at: new Date(Date.now() + 45_000).toISOString()
          }
        })
      renew()
      expect(run()?.leaseExpiresAt).toBe(Date.now() + 45_000)
      vi.advanceTimersByTime(40_000)
      renew()
      vi.advanceTimersByTime(45_000)
      expect(run()?.state).toBe('working')
      vi.advanceTimersByTime(6_000)
      expect(run()).toMatchObject({ state: 'offline', stepLabel: null, leaseExpiresAt: null })
      bridge.clearActiveRuns()
    } finally {
      vi.useRealTimers()
    }
  })
})

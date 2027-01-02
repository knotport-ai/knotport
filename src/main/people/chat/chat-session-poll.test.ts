import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ActiveChatSession, ChatSessionRunnerCallbacks } from './chat-session-state'
import { scheduleChatSessionPollIfNeeded } from './chat-session-poll'
import { runChatSyncCycle } from './chat-session-sync'
import type { ChatSyncClient } from './chat-sync-client'

vi.mock('./chat-session-sync', () => ({ runChatSyncCycle: vi.fn(async () => {}) }))

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** Connected, so the service pushes what is new and nothing else would ask for what sync left behind. */
function connected(syncUnfinished: boolean): ActiveChatSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: polling reads only these session fields.
  return {
    stopped: false,
    realtimeConnected: true,
    syncUnfinished,
    pollFailures: 0,
    pollTimer: null,
    syncChain: Promise.resolve(),
    store: { getSyncHead: () => ({ streamSeq: 1 }), hasUndeliveredOutgoing: () => false }
  } as unknown as ActiveChatSession
}

it('asks again for what sync left behind, until it is done', async () => {
  const session = connected(true)
  vi.mocked(runChatSyncCycle)
    .mockResolvedValueOnce(undefined)
    .mockImplementationOnce(async () => {
      session.syncUnfinished = false
    })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: polling asks only whether the session is current.
  const callbacks = { isCurrent: () => true } as unknown as ChatSessionRunnerCallbacks
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sync that would use it is stubbed.
  const ports = { client: {} as ChatSyncClient, pollMs: 1_000 }
  scheduleChatSessionPollIfNeeded(session, ports, callbacks)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(runChatSyncCycle).toHaveBeenCalledTimes(2)

  scheduleChatSessionPollIfNeeded(connected(false), ports, callbacks)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(runChatSyncCycle).toHaveBeenCalledTimes(2)
})

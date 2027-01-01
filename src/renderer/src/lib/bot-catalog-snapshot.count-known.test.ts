// The bots page counts its bots only once every listed host's bots are known: answered this session or
// shown from a kept last read. A host still pending (offline included), one whose read failed, or one
// still making its default bots may have more.
import { expect, it, vi } from 'vitest'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type * as KeptLists from './bot-host-kept-lists'
import {
  markBotsListFailed,
  publishBots,
  readBotCountKnown,
  setBotHostListing
} from './bot-catalog-snapshot'

const KEPT: ExecutionHostId = 'runtime:kept'
const NEW: ExecutionHostId = 'runtime:new'

vi.mock('./bot-host-kept-lists', async (importOriginal) => ({
  ...(await importOriginal<typeof KeptLists>()),
  keepBotHostList: () => {},
  readKeptBotHostList: (hostId: string) =>
    hostId === KEPT ? { bots: [], threadReplies: false, webhooks: undefined, waits: {} } : null
}))

const answer = { threadReplies: false, webhooks: undefined }
const hosts = (newState: 'live' | 'offline' | null) =>
  setBotHostListing({
    hosts: [
      { hostId: 'local', state: 'live' },
      { hostId: KEPT, state: 'live' },
      ...(newState ? [{ hostId: NEW, state: newState }] : [])
    ],
    updateNeeded: []
  })

it('knows the count only once every listed host’s bots are known', () => {
  expect(readBotCountKnown()).toBe(false)
  publishBots([], { ...answer, defaultBotsPending: true })
  expect(readBotCountKnown()).toBe(false)
  publishBots([], answer)
  expect(readBotCountKnown()).toBe(true)

  // A server shown from its kept list is known; a new one not read yet isn't, offline or live.
  hosts(null)
  expect(readBotCountKnown()).toBe(true)
  hosts('offline')
  expect(readBotCountKnown()).toBe(false)
  hosts('live')
  expect(readBotCountKnown()).toBe(false)
  publishBots([], answer, NEW)
  expect(readBotCountKnown()).toBe(true)
})

it('stops knowing the count when a kept list’s read fails, and knows it again once it answers', () => {
  publishBots([], answer)
  hosts(null)
  expect(readBotCountKnown()).toBe(true)
  markBotsListFailed(KEPT)
  expect(readBotCountKnown()).toBe(false)
  publishBots([], answer, KEPT)
  expect(readBotCountKnown()).toBe(true)
})

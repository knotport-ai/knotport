import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  recordSharedBotRunSession,
  resetSharedBotRunSessionsForTest,
  sharedBotRunSessionId
} from '../../../bots/shared-groups/shared-bot-run-sessions'
import type { RpcContext } from '../core'
import { BOT_ITEMS_OWNER_SHARED_SESSION } from './bots-items-owner-shared-session'

const getRecord = vi.hoisted(() => vi.fn())
vi.mock('../../orchestration/addressing/session-lineage/structured-session-lineage', () => ({
  readAgentSessionRecordStore: () => ({ getRecord })
}))

const recordedRun = vi.fn((_runId: string): object | null => null)
const SESSION = 'bot-group-member-fixture-confined-0123456789ab'
const mine = makeTestBot({ id: 'mine', folderWorkspaceId: 'home-mine' })
const other = makeTestBot({ id: 'other', folderWorkspaceId: 'home-other' })
const shared = makeTestBot({
  id: 'shared',
  folderWorkspaceId: 'home-mine',
  shareViewer: { accountId: 'acct', ownerName: 'Someone', teammates: [] }
})

function ask(params: { botId: string; runId?: string; sessionId?: string }, over = {}) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every field the handler reads.
  const context = {
    runtime: {
      bots: { list: () => [mine, other, shared] },
      getOrchestrationDb: () => ({ getSharedBotRun: recordedRun })
    },
    caller: { kind: 'desktop' },
    ...over
  } as unknown as RpcContext
  return BOT_ITEMS_OWNER_SHARED_SESSION.handler(params, context)
}

beforeEach(() => {
  getRecord.mockReturnValue({
    provider: 'claude',
    location: { workspaceId: folderWorkspaceKey('home-mine') }
  })
  recordSharedBotRunSession('run-1', 'mine', SESSION)
})
afterEach(() => {
  resetSharedBotRunSessionsForTest()
  getRecord.mockReset()
})

it('gives the owner the session a run is in, by run or by session', () => {
  const session = { sessionId: SESSION, agent: 'claude' }
  expect(ask({ botId: 'mine', runId: 'run-1' })).toEqual({ session })
  expect(ask({ botId: 'mine', sessionId: SESSION })).toEqual({ session })
})

it('finds a run of before the app restarted by this computer’s lasting record of it', () => {
  recordedRun.mockImplementation((runId) =>
    runId === 'run-0' ? { botId: 'mine', sessionId: SESSION } : null
  )
  expect(ask({ botId: 'mine', runId: 'run-0' })).toEqual({
    session: { sessionId: SESSION, agent: 'claude' }
  })
  expect(ask({ botId: 'other', runId: 'run-0' })).toEqual({ session: null })
  recordedRun.mockReset()
  recordedRun.mockReturnValue(null)
})

it('gives nothing for another bot, a shared bot, an ordinary chat or an unknown run', () => {
  const none = { session: null }
  expect(ask({ botId: 'other', runId: 'run-1' })).toEqual(none)
  expect(ask({ botId: 'other', sessionId: SESSION })).toEqual(none)
  expect(ask({ botId: 'shared', sessionId: SESSION })).toEqual(none)
  expect(ask({ botId: 'mine', sessionId: 'ordinary-chat' })).toEqual(none)
  expect(ask({ botId: 'mine', runId: 'run-2' })).toEqual(none)
})

it.each([
  ['a paired device that is not a phone', { pairedDeviceId: 'phone' }],
  ['an agent', { agentPrincipal: { sessionId: 'agent' } }],
  ['a scoped caller', { callerScope: {} }],
  ['a caller that is not the desktop', { caller: { kind: 'cli' } }],
  ['a caller no transport identified', { caller: undefined }]
])('refuses %s', (_who, over) => {
  expect(() => ask({ botId: 'mine', runId: 'run-1' }, over)).toThrow()
  expect(getRecord).not.toHaveBeenCalled()
})

it('forgets the oldest runs', () => {
  for (let index = 0; index < 256; index++) {
    recordSharedBotRunSession(`later-${index}`, 'mine', SESSION)
  }
  expect(sharedBotRunSessionId('run-1', 'mine')).toBeNull()
  expect(sharedBotRunSessionId('later-255', 'mine')).toBe(SESSION)
})

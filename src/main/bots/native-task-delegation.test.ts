import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'

const mocks = vi.hoisted(() => ({
  listeningProvider: vi.fn(),
  startBotSession: vi.fn(),
  closeBotSession: vi.fn(),
  setUserConversationName: vi.fn(),
  sendToSession: vi.fn(),
  showBotSessionTab: vi.fn()
}))

vi.mock('./listening-provider', () => ({
  listeningProvider: mocks.listeningProvider
}))
vi.mock('./bot-chat-session', () => ({
  startBotSession: mocks.startBotSession,
  closeBotSession: mocks.closeBotSession,
  requireStructuredHost: vi.fn(async () => ({
    setUserConversationName: mocks.setUserConversationName
  })),
  runtimeBotChats: vi.fn(() => ({
    sendToSession: mocks.sendToSession
  }))
}))
vi.mock('./bot-session-tab-show', () => ({
  showBotSessionTab: mocks.showBotSessionTab
}))

import {
  canDelegateLocalBot,
  DELEGATION_SIGN_IN_REQUIRED_MESSAGE,
  dispatchDelegatedPrivateTask,
  resolveDelegatedBotLaunch
} from './native-task-delegation'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stub runtime passed only to mocked delegates
const fakeRuntime = {} as KnotportRuntimeService

describe('native-task-delegation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.setUserConversationName.mockResolvedValue(undefined)
    mocks.closeBotSession.mockResolvedValue({ stopped: true })
    mocks.showBotSessionTab.mockResolvedValue(undefined)
    mocks.sendToSession.mockResolvedValue({ sessionId: 'sub-1' })
  })

  it('never dispatches to an unsigned-in provider and leaves target Bot unmodified', async () => {
    const target = makeTestBot({
      id: 'bot-claude',
      agent: 'claude',
      launch: { model: 'claude-sonnet-4-6' }
    })
    mocks.listeningProvider.mockResolvedValueOnce(null)

    await expect(resolveDelegatedBotLaunch(fakeRuntime, target, null)).rejects.toThrow(
      DELEGATION_SIGN_IN_REQUIRED_MESSAGE
    )
    expect(mocks.startBotSession).not.toHaveBeenCalled()
    expect(target.agent).toBe('claude')
  })

  it('inherits signed-in fallback provider without mutating target Bot and delivers prompt into sub-thread', async () => {
    const target = makeTestBot({
      id: 'bot-ops',
      name: 'Release Ops',
      agent: 'claude',
      launch: { model: 'claude-sonnet-4-6' }
    })
    mocks.listeningProvider.mockResolvedValueOnce({
      agent: 'codex',
      launch: { model: 'gpt-5.6-sol' }
    })
    mocks.startBotSession.mockResolvedValueOnce('subthread-session-42')

    const launched = await dispatchDelegatedPrivateTask(fakeRuntime, {
      target,
      modelHint: 'Gemini 4 Neon',
      title: 'Check p95 sync latency',
      scope: 'Verify p95 latency numbers for 2.14.0 release.',
      sourceLink: 'knotport://people/group/0193a600-1122-7000-8abc-001122334499/message/srv%3Am1',
      conversationTitle: 'Launch Readiness'
    })

    expect(mocks.listeningProvider).toHaveBeenCalledWith(fakeRuntime, 'Gemini 4 Neon', target)
    expect(launched.sessionId).toBe('subthread-session-42')
    expect(launched.providerAgent).toBe('codex')
    expect(launched.providerModel).toBe('gpt-5.6-sol')
    expect(target.agent).toBe('claude')
    expect(mocks.startBotSession).toHaveBeenCalledWith(
      fakeRuntime,
      expect.objectContaining({ id: 'bot-ops', agent: 'codex', launch: { model: 'gpt-5.6-sol' } }),
      expect.objectContaining({ listeningLaunch: true, background: true })
    )
    expect(mocks.sendToSession).toHaveBeenCalledWith(
      'bot-ops',
      'subthread-session-42',
      expect.stringContaining('Do not post to the group or People chat')
    )
    expect(mocks.showBotSessionTab).toHaveBeenCalledTimes(1)
  })

  it('closes the launched sub-thread if delivering the initial scope fails', async () => {
    const target = makeTestBot({ id: 'bot-ops', agent: 'codex' })
    mocks.listeningProvider.mockResolvedValueOnce({ agent: 'codex', launch: { model: 'gpt-5.6' } })
    mocks.startBotSession.mockResolvedValueOnce('subthread-fail')
    mocks.sendToSession.mockRejectedValueOnce(new Error('delivery failed'))

    await expect(
      dispatchDelegatedPrivateTask(fakeRuntime, {
        target,
        modelHint: null,
        title: 'Task',
        scope: 'Do private check',
        sourceLink: 'knotport://people/group/g1/message/m1',
        conversationTitle: 'Group'
      })
    ).rejects.toThrow('delivery failed')

    expect(mocks.closeBotSession).toHaveBeenCalledWith(fakeRuntime, 'subthread-fail')
  })

  it('rejects paused, shared-viewer, or single-session Bots', () => {
    expect(canDelegateLocalBot(makeTestBot())).toBe(true)
    expect(canDelegateLocalBot(makeTestBot({ paused: true }))).toBe(false)
    expect(
      canDelegateLocalBot(
        makeTestBot({
          shareViewer: { accountId: 'acct-1', ownerName: 'Owner', teammates: [] }
        })
      )
    ).toBe(false)
    expect(
      canDelegateLocalBot(
        makeTestBot({
          chiefOfStaff: {
            enabled: false,
            singleSession: true,
            scopes: {
              bots: false,
              sessions: false,
              activity: false,
              connectors: false,
              delegate: false
            }
          }
        })
      )
    ).toBe(false)
  })
})

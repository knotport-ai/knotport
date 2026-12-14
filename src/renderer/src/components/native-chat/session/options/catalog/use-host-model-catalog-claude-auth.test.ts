// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentSessionModelCatalogResult } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { AgentSessionOptionCatalog } from '../../../../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-types'
import { useHostModelCatalogUpgrade } from './use-host-model-catalog-upgrade'

const mock = vi.hoisted(() => ({
  call: vi.fn<(...args: unknown[]) => Promise<AgentSessionModelCatalogResult>>(),
  context: 'account-a',
  loginReturn: null as string | null,
  listeners: new Set<() => void>(),
  notify: () => {},
  subscribe: (callback: () => void) => {
    mock.listeners.add(callback)
    return () => void mock.listeners.delete(callback)
  },
  setLoginReturn: (value: string | null) => {
    mock.loginReturn = value
    mock.notify()
  }
}))
mock.notify = () => mock.listeners.forEach((listener) => listener())

vi.mock('./use-active-model-catalog-scope', () => ({
  useActiveModelCatalogScope: () => ({
    scope: useSyncExternalStore(mock.subscribe, () => mock.context),
    readScope,
    terminalWait: false
  }),
  useActiveCatalogDemand: () => ({
    markPending: noop,
    demand: noop,
    recheck: noop,
    rereads: 0
  }),
  keepVerifiedActiveCatalog: () => null
}))
vi.mock('../../../host-access/claude-terminal-login-return', async (importOriginal) => ({
  ...(await importOriginal<{ claudeTerminalLoginContext: unknown }>()),
  useClaudeTerminalLoginReturn: () => [
    useSyncExternalStore(mock.subscribe, () => mock.loginReturn),
    mock.setLoginReturn
  ]
}))
vi.mock('../../../pane/ownership/native-chat-view-memory', () => ({
  useNativeChatViewGuard: () => []
}))
vi.mock('@/runtime/native-chat/requests/structured-agent-model-catalog-call', () => ({
  callStructuredAgentModelCatalog: mock.call
}))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-support', () => ({
  structuredAgentSessionHostSupports: async () => true
}))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  structuredAgentSessionHostKey: (target: RuntimeClientTarget) =>
    target.kind === 'local' ? 'local' : target.environmentId,
  useStructuredAgentSessionHostCapabilityState: () => 'unsupported'
}))
vi.mock('@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots', () => ({
  recordHostModelCatalogSnapshot: () => {}
}))
vi.mock('@/runtime/provider-accounts/sign-in/antigravity-chat-sign-in-status', () => ({
  readAntigravityChatAuthVersion: () => 0,
  subscribeAntigravityChatSignIns: () => () => {}
}))

const noop = () => {}
const readScope = () => mock.context
const optionCatalog = { models: [], modelApply: {} } satisfies AgentSessionOptionCatalog
const signedOut = { reason: 'notSignedIn', account: 'system' } as const
const negative = { origin: 'unknown', unavailable: signedOut } as const
const unknown = { origin: 'unknown' } as const
const local = { kind: 'local' } as const
const remote = { kind: 'environment', environmentId: 'fixture-remote' } as const

function chat(enabled = true) {
  const initialProps: { enabled: boolean; target: RuntimeClientTarget } = { enabled, target: local }
  const receiveCatalog = vi.fn()
  const activeOptionRecordRef = { current: { agent: 'claude' as const, values: {} } }
  return renderHook(
    ({ enabled, target }: { enabled: boolean; target: RuntimeClientTarget }) =>
      useHostModelCatalogUpgrade({
        agent: 'claude',
        sessionId: 'fixture-chat',
        target,
        enabled,
        optionCatalog,
        newLaunch: false,
        fence: null,
        receiveCatalog,
        activeOptionRecordRef,
        updateOptionState: noop
      }),
    { initialProps }
  )
}

afterEach(() => {
  cleanup()
  mock.call.mockReset()
  mock.context = 'account-a'
  mock.loginReturn = null
})

it('foreground focus requests a fresh probe and ignores the verdict superseded by that request', async () => {
  mock.call.mockResolvedValueOnce(negative)
  const page = chat()
  await waitFor(() => expect(page.result.current.unavailable).toEqual(signedOut))
  mock.call.mockResolvedValueOnce(unknown)
  act(() => window.dispatchEvent(new Event('focus')))
  await waitFor(() => {
    expect(mock.call).toHaveBeenLastCalledWith(
      local,
      expect.objectContaining({ relist: true, waitForListing: true }),
      undefined
    )
    expect(page.result.current.unavailable).toBeNull()
  })
})

it('consumes a same-chat terminal login return after remount and ignores it under another account', async () => {
  mock.loginReturn = JSON.stringify([local, 'fixture-chat', 'account-a'])
  mock.call.mockResolvedValue(unknown)
  const page = chat()
  await waitFor(() =>
    expect(
      mock.call.mock.calls.some(
        ([, request]) => !!request && typeof request === 'object' && 'relist' in request
      )
    ).toBe(true)
  )
  expect(mock.loginReturn).toBeNull()
  page.unmount()
  mock.call.mockClear()
  mock.context = 'account-b'
  mock.loginReturn = JSON.stringify([local, 'fixture-chat', 'account-a'])
  chat()
  await waitFor(() => expect(mock.call).toHaveBeenCalled())
  expect(mock.call.mock.calls).not.toContainEqual([
    local,
    expect.objectContaining({ relist: true }),
    undefined
  ])
})

it('late verdicts from an earlier host or account cannot replace the currently observed result', async () => {
  const oldHost = Promise.withResolvers<AgentSessionModelCatalogResult>()
  const oldAccount = Promise.withResolvers<AgentSessionModelCatalogResult>()
  mock.call
    .mockReturnValueOnce(oldHost.promise)
    .mockReturnValueOnce(oldAccount.promise)
    .mockResolvedValue(unknown)
  const page = chat()
  await waitFor(() => expect(mock.call).toHaveBeenCalledTimes(1))

  page.rerender({ enabled: true, target: remote })
  await waitFor(() =>
    expect(mock.call).toHaveBeenLastCalledWith(remote, expect.anything(), undefined)
  )
  act(() => {
    mock.context = 'account-b'
    mock.notify()
  })
  await waitFor(() => expect(mock.call).toHaveBeenCalledTimes(3))
  await act(async () => {
    oldHost.resolve(negative)
    oldAccount.resolve(negative)
  })
  expect(page.result.current.unavailable).toBeNull()
})

it('an explicit refresh exposes a new logout without using the previous catalog result', async () => {
  mock.call.mockResolvedValueOnce(unknown).mockResolvedValueOnce(negative)
  const page = chat()
  await waitFor(() => expect(mock.call).toHaveBeenCalledTimes(1))
  act(() => page.result.current.demandModelCatalog())
  await waitFor(() => expect(page.result.current.unavailable).toEqual(signedOut))
  expect(mock.call).toHaveBeenLastCalledWith(
    local,
    expect.objectContaining({ relist: true, waitForListing: true }),
    undefined
  )
})

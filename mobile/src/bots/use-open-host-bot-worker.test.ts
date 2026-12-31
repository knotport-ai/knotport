import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BotChatTreeWorker } from '../../../src/shared/bots/bot-chat-tree'
import { MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY } from '../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { useOpenHostBotWorker } from './use-open-host-bot-worker'

const mocks = vi.hoisted(() => ({ pathname: '/host', connection: 'connected', find: vi.fn() }))
vi.mock('expo-router', () => ({ usePathname: () => mocks.pathname }))
vi.mock('../session/native-chat/agent-session/open-mobile-structured-session', () => ({
  openMobileStructuredSession: mocks.find
}))
vi.mock('../session/tabs/mobile-agent-message-terminal', () => ({
  openMobileAgentMessageTerminal: vi.fn()
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: opening a worker reads only its bot's host
const HOME = { worktreeId: 'folder:home', displayName: 'Alpha Bot' } as Worktree
const openWorktreeSession = vi.fn()
const setActionError = vi.fn()
const CONTROLLER = {
  actions: { openWorktreeSession },
  client: { getState: () => mocks.connection },
  hostCapabilities: [MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY],
  state: { setActionError }
}
let renderer: ReactTestRenderer
let open: ReturnType<typeof useOpenHostBotWorker>

function Probe() {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook reads only these parts, and never calls the client itself
  open = useOpenHostBotWorker(CONTROLLER as unknown as Parameters<typeof useOpenHostBotWorker>[0])
  return null
}

const worker = (key: string, fields: Partial<BotChatTreeWorker> = {}): BotChatTreeWorker => ({
  key,
  title: 'Read logs',
  state: 'running',
  startedAt: 1,
  worktreeId: 'shared',
  dispatchId: key,
  ...fields
})
const press = (each: BotChatTreeWorker) => act(async () => open(HOME, each, 'Read the logs'))
/** Each Dispatch's own session, both in one workspace. */
const found = (sessionId: string) => ({
  kind: 'opened',
  target: { worktreeId: 'shared', sessionId }
})

beforeEach(() => {
  mocks.pathname = '/host'
  mocks.connection = 'connected'
  mocks.find.mockImplementation(async ({ source }) =>
    found(source.party.address.replace('dispatch:', 'session-'))
  )
  act(() => {
    renderer = create(createElement(Probe))
  })
})
afterEach(() => {
  act(() => renderer.unmount())
  vi.resetAllMocks()
})

it('opens each worker at its own session when two share a workspace', async () => {
  await press(worker('one'))
  await press(worker('two'))
  const [first, second] = openWorktreeSession.mock.calls
  expect(first![0]).toMatchObject({ worktreeId: 'shared', displayName: 'Read the logs' })
  expect(first![1]).toContain('session-one')
  expect(second![1]).toContain('session-two')
})

it('finds the session of a worker with no workspace on record', async () => {
  await press(worker('one', { worktreeId: undefined }))
  expect(openWorktreeSession).toHaveBeenCalledWith(
    expect.objectContaining({ worktreeId: 'shared' }),
    expect.stringContaining('session-one')
  )
})

it('goes straight to a known pane, and to the workspace of a worker that never started', async () => {
  await press(worker('one', { paneKey: 'pane' }))
  await press(worker('two', { state: 'failed', neverStarted: true }))
  expect(mocks.find).not.toHaveBeenCalled()
  expect(openWorktreeSession.mock.calls.map((call) => call[1])).toEqual(['pane', undefined])
})

it('drops a lookup once another worker is pressed or the page is left', async () => {
  let answer: (value: unknown) => void = () => {}
  mocks.find.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
  const settle = (sessionId: string) => act(async () => answer(found(sessionId)))
  await press(worker('one'))
  const first = mocks.find.mock.calls[0]![0]
  expect(first.current()).toBe(true)
  await press(worker('two', { paneKey: 'pane' }))
  expect(first.current()).toBe(false)
  mocks.pathname = '/elsewhere'
  await press(worker('three'))
  const third = mocks.find.mock.calls[1]![0]
  act(() => renderer.update(createElement(Probe)))
  expect(third.current()).toBe(false)
  await settle('session-three')
  expect(openWorktreeSession).toHaveBeenCalledTimes(1)
})

it('says why when its session cannot open', async () => {
  mocks.find.mockResolvedValue({
    kind: 'failed',
    failure: { reason: 'unknown', beforeEffects: true }
  })
  await press(worker('one'))
  expect(openWorktreeSession).not.toHaveBeenCalled()
  expect(setActionError).toHaveBeenCalledWith(expect.any(String))
})

it('still opens the workspace of a pressed line when its session cannot open, or while offline', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: opening a line reads only its workspace's name and host
  const line = { worktreeId: 'shared', displayName: 'brisk-otter', repo: 'repo' } as Worktree
  const pressLine = () => act(async () => open(HOME, worker('one'), 'Read the logs', line))
  await pressLine()
  expect(openWorktreeSession).toHaveBeenLastCalledWith(line, expect.stringContaining('session-one'))
  mocks.find.mockResolvedValue({
    kind: 'failed',
    failure: { reason: 'unknown', beforeEffects: true }
  })
  await pressLine()
  expect(openWorktreeSession).toHaveBeenLastCalledWith(line)
  mocks.connection = 'disconnected'
  await pressLine()
  expect(openWorktreeSession).toHaveBeenLastCalledWith(line, undefined)
  expect(mocks.find).toHaveBeenCalledTimes(2)
  expect(setActionError).not.toHaveBeenCalled()
})

it("opens a worker on its own host, not another host's workspace of the same id", async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: opening a line reads only its workspace's name and host
  const local = { worktreeId: 'shared', hostId: 'local', displayName: 'brisk-otter' } as Worktree
  const lab: Worktree = { ...local, hostId: 'runtime:lab' }
  const remote = worker('one', { paneKey: 'pane', hostId: 'runtime:lab', host: 'remote' })
  await act(async () => open(HOME, remote, 'Read the logs', local))
  expect(openWorktreeSession).toHaveBeenLastCalledWith(
    { worktreeId: 'shared', hostId: 'runtime:lab', displayName: 'Read the logs', repo: '' },
    'pane'
  )
  await act(async () => open(HOME, remote, 'Read the logs', lab))
  expect(openWorktreeSession).toHaveBeenLastCalledWith(lab, 'pane')
})

it('opens a remote worker with no host named where its Dispatch is found, though its pane is known', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: opening a line reads only its workspace's name and host
  const den = {
    worktreeId: 'shared',
    hostId: 'runtime:den',
    displayName: 'brisk-otter'
  } as unknown as Worktree
  const unnamed = worker('one', { paneKey: 'pane', host: 'remote' })
  mocks.find.mockImplementation(async ({ client }) =>
    client === CONTROLLER.client
      ? { kind: 'failed', failure: { reason: 'unknown', beforeEffects: true, pairedServer: 'lab' } }
      : found('session-one')
  )
  const lab = {
    worktreeId: 'shared',
    hostId: 'runtime:lab',
    displayName: 'Read the logs',
    repo: ''
  }
  await press(unnamed)
  expect(openWorktreeSession).toHaveBeenLastCalledWith(lab, expect.stringContaining('session-one'))
  // Even from the line of the other server's copy.
  await act(async () => open(HOME, unnamed, 'Read the logs', den))
  expect(openWorktreeSession).toHaveBeenLastCalledWith(lab, expect.stringContaining('session-one'))
})

it.each([
  ['its Dispatch is not found', { dispatchId: 'one' }],
  ['it has no Dispatch', { dispatchId: undefined }],
  ['its agent never started', { neverStarted: true as const }]
])('opens nothing for a remote worker with no host named when %s', async (_, fields) => {
  mocks.find.mockResolvedValue({
    kind: 'failed',
    failure: { reason: 'unknown', beforeEffects: true }
  })
  await press(worker('one', { paneKey: 'pane', host: 'remote', ...fields }))
  expect(openWorktreeSession).not.toHaveBeenCalled()
  expect(setActionError).toHaveBeenCalledWith(expect.any(String))
})

// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import type * as BotHosts from '@/lib/bot-hosts'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import SharedBotSessionSheet from './SharedBotSessionSheet'
import {
  closeSharedBotSessionInspector,
  inspectSharedBotSession,
  useSharedBotSessionInspector
} from './shared-bot-session-inspector'

type Mocks = { rpc: Mock; stop: Mock; session: Mock; controller: Record<string, unknown> }
const mocks = vi.hoisted((): Mocks => ({
  rpc: vi.fn(),
  stop: vi.fn(async () => null),
  session: vi.fn(),
  controller: {}
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHosts>()),
  callBotRpc: mocks.rpc
}))
vi.mock('../native-chat/session/status/structured-agent-session-status-hooks', () => ({
  useStructuredAgentSessionHostExecution: () => ({ agent: null, stopping: false })
}))
vi.mock('../native-chat/session/structured/use-structured-agent-session', () => ({
  useStructuredAgentSession: (args: unknown) => {
    mocks.session(args)
    return mocks.controller
  }
}))
vi.mock('../native-chat/use-native-chat-structured-session-controller', () => ({
  structuredTranscriptState: () => ({ isWorking: mocks.controller.isWorking })
}))
vi.mock('../native-chat/NativeChatMessageList', () => ({
  NativeChatMessageList: ({ session }: { session: { messages: { id: string }[] } }) => (
    <ol data-testid="transcript">{session.messages.map((m) => m.id).join()}</ol>
  )
}))

const bot = makeTestBot({ id: 'mine', name: 'Developer', hostId: 'local' })

beforeEach(() => {
  mocks.controller = {
    messages: [{ id: 'tool-call' }],
    status: 'ready',
    isWorking: true,
    canStop: true,
    stopPressed: false,
    stop: mocks.stop,
    prompts: [],
    contextClear: {},
    historyWindow: { shown: false }
  }
  mocks.rpc.mockResolvedValue({ session: { sessionId: 'hidden', agent: 'claude' } })
})
afterEach(() => {
  cleanup()
  act(closeSharedBotSessionInspector)
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('shows the session’s own transcript with Stop and no composer', async () => {
  render(<SharedBotSessionSheet />)
  act(() => inspectSharedBotSession(bot, 'hidden-1'))
  expect((await screen.findByTestId('transcript')).textContent).toBe('tool-call')
  expect(mocks.rpc).toHaveBeenCalledWith({ hostId: 'local' }, 'bots.items.owner.sharedSession', {
    botId: 'mine',
    sessionId: 'hidden-1'
  })
  expect(mocks.session).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'hidden' }))
  expect(screen.getByText('Read-only · Only you can see this')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(mocks.stop).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(useSharedBotSessionInspector.getState().open).toBeNull()
})

it('has no Stop once the run has ended', async () => {
  mocks.controller = { ...mocks.controller, isWorking: false, canStop: false }
  render(<SharedBotSessionSheet />)
  act(() => inspectSharedBotSession(bot, 'hidden-1'))
  await screen.findByTestId('transcript')
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
})

it('asks again while the run has no session yet', async () => {
  vi.useFakeTimers()
  mocks.rpc.mockResolvedValueOnce({ session: null })
  render(<SharedBotSessionSheet />)
  act(() => inspectSharedBotSession(bot, 'hidden-1'))
  await act(async () => vi.advanceTimersByTimeAsync(0))
  expect(screen.getByText('Nothing has run here yet.')).toBeTruthy()
  await act(async () => vi.advanceTimersByTimeAsync(2000))
  expect(screen.getByTestId('transcript')).toBeTruthy()
})

it('never opens for a bot that isn’t the owner’s own on this computer', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the catalog lists a paired server's bots with that host's id, which the stored type leaves out.
  const paired = { ...bot, hostId: 'runtime:env-1' as never }
  render(<SharedBotSessionSheet />)
  act(() => inspectSharedBotSession(paired, 'hidden-1'))
  act(() =>
    inspectSharedBotSession(
      { ...bot, shareViewer: { accountId: 'a', ownerName: 'Someone', teammates: [] } },
      'hidden-1'
    )
  )
  await waitFor(() => expect(useSharedBotSessionInspector.getState().open).toBeNull())
  expect(mocks.rpc).not.toHaveBeenCalled()
})

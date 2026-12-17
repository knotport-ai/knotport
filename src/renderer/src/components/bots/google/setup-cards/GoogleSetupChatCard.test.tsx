// @vitest-environment happy-dom
import { makeTestBot } from '../../../../../../shared/bots/bot.test-fixture'
import { fireEvent, render, screen, cleanup } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import type { GoogleSetupRun } from '../../../../../../shared/google/google-setup-run'
import { GoogleSetupChatCard } from './GoogleSetupChatCard'
import { answerGoogleSetup, startGoogleSetupInChat } from './google-setup-run-store'

const mock = vi.hoisted((): { run: GoogleSetupRun | null; call: ReturnType<typeof vi.fn> } => ({
  run: null,
  call: vi.fn()
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: vi.fn(),
  useCardBot: () => ({ bot: { id: 'bot', hostId: 'local', name: 'Milo' } })
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  callBotRpc: mock.call
}))
vi.mock('./google-setup-run-store', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useGoogleSetupRun: () => mock.run
}))
vi.mock('./GoogleSetupConnectCards', () => ({
  GoogleSetupConnectCard: () => <p>Sign in</p>,
  GoogleSetupConnectedCard: () => <p>Receipt</p>
}))
vi.mock('./GoogleSetupProgressCards', () => ({
  GoogleSetupProgressCard: () => <p>Progress</p>,
  GoogleSetupStepCard: () => <p>Step</p>
}))
afterEach(() => {
  cleanup()
  mock.run = null
  vi.clearAllMocks()
})
const run: GoogleSetupRun = {
  botId: 'bot',
  id: 'first',
  revision: 1,
  startedAt: 1,
  updatedAt: 1,
  state: 'running',
  mode: 'do-it-for-me',
  answers: { path: { values: ['do-it-for-me'], at: 1 } },
  steps: {}
}
const card = { botId: 'bot', runId: 'first', card: 'services' } as const
it('uses the live step, keeps stale copies inert and changes the setup method in place', () => {
  const { container, rerender } = render(<GoogleSetupChatCard card={card} fallback="Legacy" />)
  expect(screen.getByText('Legacy')).toBeTruthy()
  mock.run = { ...run, cardCopies: { services: 1 } }
  rerender(<GoogleSetupChatCard card={card} fallback="Legacy" />)
  expect(screen.queryByRole('button')).toBeNull()
  rerender(<GoogleSetupChatCard card={{ ...card, copy: 1 }} fallback="Legacy" />)
  expect(container.querySelectorAll('[data-connector-card]')).toHaveLength(1)
  expect(screen.getAllByRole('switch')).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: 'Change' }))
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.getByText('Guide me here')).toBeTruthy()
  mock.run = { ...run, state: 'failed' }
  rerender(<GoogleSetupChatCard card={card} fallback="Legacy" />)
  expect(screen.getByText('Progress')).toBeTruthy()
  mock.run = {
    ...run,
    mode: 'unchosen',
    answers: { path: { at: 1, values: ['import'] } },
    steps: { client: { status: 'skipped' } }
  }
  rerender(<GoogleSetupChatCard card={card} fallback="Legacy" />)
  expect(screen.getByText('Sign in')).toBeTruthy()
})
it('coalesces duplicate submissions and releases the guard for retry', async () => {
  mock.call.mockResolvedValue({ run, blocker: null })
  const answer = () => answerGoogleSetup({ id: 'bot', hostId: 'local' }, 'services', ['gmail'])
  await Promise.all([answer(), answer()])
  expect(mock.call).toHaveBeenCalledTimes(1)
  await answer()
  expect(mock.call).toHaveBeenCalledTimes(2)
})

it('skips new-app setup for a saved client but never overwrites a resumed choice', async () => {
  const start = () =>
    startGoogleSetupInChat(makeTestBot({ id: 'bot' }), 'add-connector', { signInOnly: true })
  mock.call.mockResolvedValue({ run })
  await start()
  expect(mock.call).toHaveBeenCalledTimes(1)
  mock.call.mockResolvedValue({ run: { ...run, mode: 'unchosen', answers: {} } })
  await start()
  expect(mock.call).toHaveBeenCalledTimes(3)
  expect(mock.call).toHaveBeenLastCalledWith(expect.anything(), 'bots.googleSetup.answer', {
    botId: 'bot',
    card: 'path',
    values: ['import']
  })
})

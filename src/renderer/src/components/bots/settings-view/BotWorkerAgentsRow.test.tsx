// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { BotCodeWork } from '../../../../../shared/bots/bot-code-work'
import { empty as bot } from '../bot-connectors-host-fixture'
import { BotWorkerAgentsRow } from './BotWorkerAgentsRow'

beforeEach(() => {
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    settings: getDefaultSettings('/Users/test')
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

/** The switch of a bot with this answer, on a computer with that default; what a press saves. */
function press(codeWork?: BotCodeWork, computer?: BotCodeWork) {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/Users/test'),
      ...(computer ? { botCodeWork: computer } : {})
    }
  })
  const update = vi.fn(async () => null)
  const own = { ...bot, hostId: 'local' as const, ...(codeWork ? { codeWork } : {}) }
  render(<BotWorkerAgentsRow bot={own} update={update} />)
  const control = screen.getByRole('switch', { name: 'Use worker agents' })
  const on = control.getAttribute('aria-checked') === 'true'
  fireEvent.click(control)
  cleanup()
  return { on, saved: update.mock.calls }
}

it('is on for a bot nobody set, and saves its own answer when switched off', () => {
  expect(press()).toEqual({ on: true, saved: [[{ codeWork: 'self' }]] })
})

it("follows its computer, and clears its own answer when set back to the computer's", () => {
  expect(press(undefined, 'self')).toEqual({ on: false, saved: [[{ codeWork: 'workers' }]] })
  expect(press('workers', 'self')).toEqual({ on: true, saved: [[{ codeWork: null }]] })
  expect(press('self')).toEqual({ on: false, saved: [[{ codeWork: null }]] })
})

it('says what each answer means for the chat', () => {
  const { rerender } = render(<BotWorkerAgentsRow bot={bot} update={vi.fn()} />)
  expect(screen.getByText(/so you can keep talking to this bot/)).toBeTruthy()
  rerender(<BotWorkerAgentsRow bot={{ ...bot, codeWork: 'self' }} update={vi.fn()} />)
  expect(screen.getByText(/stays busy until it is done/)).toBeTruthy()
})

it('is absent for a bot whose computer does not know the setting', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a paired computer's bot carries its host id here, which the stored record's type leaves out.
  const paired = { ...bot, hostId: 'runtime:older' as never }
  render(<BotWorkerAgentsRow bot={paired} update={vi.fn()} />)
  expect(screen.queryByRole('switch')).toBeNull()
})

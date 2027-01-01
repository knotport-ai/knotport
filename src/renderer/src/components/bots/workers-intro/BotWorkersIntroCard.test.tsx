// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { BotWorkersIntroCard } from './BotWorkersIntroCard'

const updateSettings = vi.fn()
const openSettingsTarget = vi.fn()
const openSettingsPage = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    updateSettings,
    openSettingsTarget,
    openSettingsPage
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const show = (settings: Partial<GlobalSettings>) => {
  useAppStore.setState({ settings: { ...getDefaultSettings('/Users/test'), ...settings } })
  return render(<BotWorkersIntroCard />)
}

it('shows once a bot has used a worker, and a dismissal settles it', async () => {
  show({ botWorkersIntro: 'due' })
  expect(await screen.findByText('Your bot handed this to a worker')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(updateSettings).toHaveBeenCalledWith({ botWorkersIntro: 'told' })
  expect(openSettingsPage).not.toHaveBeenCalled()
})

it('opens the bot settings, where the choice is', async () => {
  show({ botWorkersIntro: 'due' })
  fireEvent.click(await screen.findByRole('button', { name: 'Open settings' }))
  expect(updateSettings).toHaveBeenCalledWith({ botWorkersIntro: 'told' })
  expect(openSettingsTarget).toHaveBeenCalledWith({ pane: 'bots', repoId: null })
  expect(openSettingsPage).toHaveBeenCalledOnce()
})

it.each<Partial<GlobalSettings>>([{}, { botWorkersIntro: 'told' }])(
  'stays away with %o',
  async (settings) => {
    const { container } = show(settings)
    // The card is a chunk of its own, already loaded by the tests above.
    await Promise.resolve()
    expect(container.textContent).toBe('')
  }
)

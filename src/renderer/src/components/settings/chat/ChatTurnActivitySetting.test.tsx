// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { ChatTurnActivitySetting } from './ChatTurnActivitySetting'

const store = vi.hoisted(() => ({ settingsSearchQuery: '' }))
vi.mock('@/store/index', () => ({
  useAppStore: (selector: (state: typeof store) => unknown) => selector(store)
}))

afterEach(() => {
  cleanup()
  store.settingsSearchQuery = ''
})

function setting(overrides: Partial<GlobalSettings> = {}) {
  const updateSettings = vi.fn()
  const settings = { ...getDefaultSettings('/fixture-home'), ...overrides }
  render(<ChatTurnActivitySetting settings={settings} updateSettings={updateSettings} />)
  return updateSettings
}

const choice = (name: string) => screen.getByRole('radio', { name })
const chosen = () =>
  screen
    .getAllByRole('radio')
    .filter((option) => option.getAttribute('aria-checked') === 'true')
    .map((option) => option.textContent)

describe('the agent steps setting', () => {
  it('is the summary for someone who never chose', () => {
    const updateSettings = setting()
    expect(getDefaultSettings('/fixture-home').nativeChatStepDensity).toBeUndefined()
    expect(chosen()).toEqual(['Summary'])
    fireEvent.click(choice('Show every step'))
    expect(updateSettings).toHaveBeenCalledWith({ nativeChatStepDensity: 'every-step' })
  })

  it('goes back to the summary', () => {
    const updateSettings = setting({ nativeChatStepDensity: 'every-step' })
    expect(chosen()).toEqual(['Show every step'])
    fireEvent.click(choice('Summary'))
    expect(updateSettings).toHaveBeenCalledWith({ nativeChatStepDensity: 'summary' })
  })

  it('is found by what it does to the steps', () => {
    store.settingsSearchQuery = 'collapse'
    setting()
    expect(screen.getByText('Agent steps')).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
  })
})

// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { TerminalAdvancedSection } from './TerminalAdvancedSection'

const updateSettings = vi.fn()
const setScrollbackMode = vi.fn()

function show(scrollbackMode: 'preset' | 'custom' = 'preset'): void {
  render(
    <TerminalAdvancedSection
      settings={{ ...getDefaultSettings('/home/me'), terminalScrollbackRows: 10_000 }}
      updateSettings={updateSettings}
      scrollbackMode={scrollbackMode}
      setScrollbackMode={setScrollbackMode}
      searchQuery=""
      showWindowsPowerShellImplementation={false}
      isMac={false}
    />
  )
}
const radio = (name: string): HTMLElement => screen.getByRole('radio', { name })

beforeEach(() => useAppStore.setState({ settingsSearchQuery: '' }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('offers each number of rows by its full name', () => {
  show()
  const group = screen.getByRole('radiogroup', { name: 'Scrollback rows' })
  expect([...group.children].map((each) => each.textContent)).toEqual([
    '5k',
    '10k',
    '25k',
    '50k',
    'Custom'
  ])
  expect(radio('10000 rows').getAttribute('aria-checked')).toBe('true')
  fireEvent.click(radio('10000 rows'))
  expect(setScrollbackMode).not.toHaveBeenCalled()
  fireEvent.click(radio('25000 rows'))
  expect(setScrollbackMode).toHaveBeenLastCalledWith('preset')
  expect(updateSettings.mock.calls).toEqual([[{ terminalScrollbackRows: 25_000 }]])
  fireEvent.click(radio('Custom'))
  expect(setScrollbackMode).toHaveBeenLastCalledWith('custom')
  expect(updateSettings).toHaveBeenCalledTimes(1)
})

it('trims no open terminal while arrows pass over the choices', () => {
  show('custom')
  radio('Custom').focus()
  fireEvent.keyDown(radio('Custom'), { key: 'ArrowRight' })
  expect(document.activeElement).toBe(radio('5000 rows'))
  expect(radio('Custom').getAttribute('aria-checked')).toBe('true')
  expect(updateSettings).not.toHaveBeenCalled()
  expect(setScrollbackMode).not.toHaveBeenCalled()
})

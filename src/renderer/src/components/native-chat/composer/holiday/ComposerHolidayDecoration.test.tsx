// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import { showHolidayDecorations } from '../../../../../../shared/settings/holiday-decorations'
import { useAppStore } from '@/store/index'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installWebPreloadApi } from '@/web/web-preload-api'
import { AppearanceInterfaceSection } from '@/components/settings/appearance/AppearanceInterfaceSection'
import { NativeChatComposerCard } from '../editor/NativeChatComposerCard'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

beforeAll(() => {
  installWebPreloadApi()
})
const previous = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState({ settings: previous.settings, updateSettings: previous.updateSettings })
  vi.useRealTimers()
})

function Appearance() {
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  return (
    settings && (
      <AppearanceInterfaceSection
        settings={settings}
        updateSettings={updateSettings}
        applyTheme={() => {}}
        fontSuggestions={[]}
        isDesktopMac={false}
        isDesktopWindows={false}
      />
    )
  )
}

it('keeps the same snowflake in sync with Appearance in both directions', () => {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/test'), holidayDecorations: 'on' },
    updateSettings: async (updates) => {
      useAppStore.setState((state) => ({
        settings: { ...getDefaultSettings('/test'), ...state.settings, ...updates }
      }))
    }
  })
  const { container } = render(
    <TooltipProvider>
      <Appearance />
      <NativeChatComposerCard>
        <textarea />
      </NativeChatComposerCard>
    </TooltipProvider>
  )
  const options = within(screen.getByRole('radiogroup', { name: 'Holiday decorations' }))
  const button = screen.getByRole('button', { name: 'Turn off holiday decorations' })
  const check = (enabled: boolean) => {
    expect(button.getAttribute('aria-pressed')).toBe(String(enabled))
    expect(button.isConnected).toBe(true)
    expect(Boolean(container.querySelector('.composer-ornaments'))).toBe(enabled)
    expect(
      options.getByRole('radio', { name: enabled ? 'On' : 'Off' }).getAttribute('aria-checked')
    ).toBe('true')
  }
  check(true)
  fireEvent.click(button)
  check(false)
  expect(button.title).toBe('Turn on holiday decorations')
  fireEvent.click(button)
  check(true)
  fireEvent.click(options.getByRole('radio', { name: 'Off' }))
  check(false)
  fireEvent.click(options.getByRole('radio', { name: 'On' }))
  check(true)
})

it('does not duplicate the switch on queue edits or launch prompts', () => {
  const { container } = render(
    <>
      <NativeChatComposerCard editing>edit</NativeChatComposerCard>
      <NativeChatComposerCard launch>launch</NativeChatComposerCard>
    </>
  )
  expect(container.querySelector('.snowflake-toggle')).toBeNull()
})

it('respects local holiday boundaries and explicit overrides', () => {
  for (const [month, day, active] of [
    [11, 14, false],
    [11, 15, true],
    [0, 5, true],
    [0, 6, false],
    [6, 1, false]
  ] as const) {
    const date = new Date(2026, month, day)
    expect(showHolidayDecorations('auto', date)).toBe(active)
    expect(showHolidayDecorations('on', date)).toBe(true)
    expect(showHolidayDecorations('off', date)).toBe(false)
  }
})

it('keeps ornaments static without falling snow under reduced motion', () => {
  const css = readFileSync(join(import.meta.dirname, 'composer-holiday.css'), 'utf8')
  const reduced = css.split('@media (prefers-reduced-motion: reduce)')[1].split('@keyframes')[0]
  expect(reduced).toMatch(/\.snow-sky\s*\{\s*display:\s*none/)
  for (const name of ['santa-hat', 'santa-pom', 'bell-swing', 'snowflake-toggle svg']) {
    expect(reduced).toContain(`.${name}`)
  }
  expect(reduced).toMatch(/animation:\s*none/)
  expect(reduced).toMatch(/transition:\s*none/)
})

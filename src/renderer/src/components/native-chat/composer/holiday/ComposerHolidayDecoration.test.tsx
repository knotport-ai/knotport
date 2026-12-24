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
    expect(Boolean(container.querySelector('.composer-snow'))).toBe(enabled)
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

it('decorates a joined card on its bottom edge too, leaving the card joined above it alone', () => {
  const { container } = render(
    <>
      <div data-testid="joined-above">question</div>
      <NativeChatComposerCard joined>joined</NativeChatComposerCard>
    </>
  )
  const card = container.querySelector('.native-chat-composer-card')!
  expect(container.querySelectorAll('.snowflake-toggle')).toHaveLength(1)
  expect(card.nextElementSibling?.matches('[data-composer-holiday]')).toBe(true)
  // A joined card carries no floating pill line either: its prompt sits in flow.
  expect(container.querySelector('[data-composer-float-line]')).toBeNull()
  expect(screen.getByTestId('joined-above').nextElementSibling).toBe(card)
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

it('stills the snow and the snowbank and holds the switch still under reduced motion', () => {
  const css = readFileSync(join(import.meta.dirname, 'composer-holiday.css'), 'utf8')
  const reduced = css.split('@media (prefers-reduced-motion: reduce)')[1].split('@keyframes')[0]
  expect(reduced).toMatch(
    /\.snow-fall,\s*\.snowbank-glow,\s*\.snowbank-sparkle\s*\{\s*display:\s*none/
  )
  expect(reduced).toMatch(/\.snowflake-toggle\s*\{\s*transition:\s*none/)
  // Whole sheets move, never a flake or a glint on its own, and all on one clock with no offsets.
  const outside = css.replace(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\n\}\n/, '')
  const loops = outside.match(/animation: [^;]+;/g) ?? []
  expect(loops).toHaveLength(3)
  for (const loop of loops) {
    expect(loop).toMatch(
      /^animation: composer-\w+ var\(--holiday-cycle\) (linear|ease-in-out) infinite;$/
    )
  }
  // Every frame moves by transform and opacity alone, so nothing relayouts or repaints the card.
  const frames = css.split('@keyframes').slice(1)
  expect(frames).toHaveLength(5)
  for (const frame of frames) {
    for (const [, property] of frame.matchAll(/([a-z-]+)\s*:/g)) {
      expect(['transform', 'opacity'], property).toContain(property)
    }
  }
})

it('moves a handful of sheets instead of every flake', () => {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/test'), holidayDecorations: 'on' }
  })
  const { container } = render(<NativeChatComposerCard>text</NativeChatComposerCard>)
  expect(container.querySelectorAll('.snow-fall > .snow-sheet')).toHaveLength(2)
  expect(container.querySelectorAll('.snow-sheet > .flake').length).toBeGreaterThan(20)
})

it('holds still in a window behind others and while a reply streams', () => {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/test'), holidayDecorations: 'on' }
  })
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const { container } = render(<NativeChatComposerCard>text</NativeChatComposerCard>)
  const holiday = container.querySelector('[data-composer-holiday]')!
  expect(holiday.hasAttribute('data-composer-holiday-still')).toBe(false)
  focus.mockReturnValue(false)
  fireEvent.blur(window)
  expect(holiday.hasAttribute('data-composer-holiday-still')).toBe(true)
  focus.mockReturnValue(true)
  fireEvent.focus(window)
  expect(holiday.hasAttribute('data-composer-holiday-still')).toBe(false)
  const css = readFileSync(join(import.meta.dirname, 'composer-holiday.css'), 'utf8')
  expect(css).toMatch(
    /\[data-native-chat-working='true'\] \.composer-holiday, \[data-composer-holiday-still\]\)\s*:is\(\.snow-sheet, \.snowbank-shimmer, \.snowbank-glints\) \{\s*animation-play-state: paused/
  )
})

// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatEffortSlider, type NativeChatEffortStop } from './NativeChatEffortSlider'
import { effortSliderLevels } from './native-chat-effort-levels'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const level = (value: string, label = value) => ({ value, label })
const STOPS: NativeChatEffortStop[] = [
  level('low', 'Low'),
  level('medium', 'Med'),
  level('high', 'High'),
  level('xhigh', 'XHigh'),
  level('max', 'Max')
]

function renderSegmented(props: Partial<Parameters<typeof NativeChatEffortSlider>[0]> = {}) {
  const onValueChange = vi.fn()
  const { container } = render(
    <NativeChatEffortSlider
      stops={STOPS}
      value="medium"
      onValueChange={onValueChange}
      ariaLabel="Effort"
      {...props}
    />
  )
  return {
    onValueChange,
    container,
    group: screen.queryByRole('radiogroup', { name: 'Effort' }),
    radios: screen.queryAllByRole('radio')
  }
}

it('orders each agent’s levels into stops, with the agent default first and Ultracode apart', () => {
  const claude = effortSliderLevels(
    ['max', 'default', 'ultracode', 'low', 'xhigh', 'medium', 'high'].map((v) => level(v))
  )
  expect(claude.stops.map((stop) => stop.value)).toEqual([
    'default',
    'low',
    'medium',
    'high',
    'xhigh',
    'max'
  ])
  expect(claude.ultracode?.value).toBe('ultracode')
  const codex = effortSliderLevels(['xhigh', 'high', 'medium', 'low'].map((v) => level(v)))
  expect(codex.stops.map((stop) => stop.value)).toEqual(['low', 'medium', 'high', 'xhigh'])
  expect(codex.ultracode).toBeUndefined()
  expect(effortSliderLevels(['low', 'high'].map((v) => level(v))).stops).toHaveLength(2)
  expect(effortSliderLevels([]).stops).toHaveLength(0)
})

it('renders null when <= 1 stop exists or when disabled', () => {
  expect(renderSegmented({ stops: [] }).container.firstChild).toBeNull()
  cleanup()
  expect(
    renderSegmented({ stops: [level('low', 'Low')], value: 'low' }).container.firstChild
  ).toBeNull()
  cleanup()
  expect(renderSegmented({ disabled: true }).container.firstChild).toBeNull()
})

it('selects on 1-click and steps with Left/Right/Home/End keys while animating indicator transform', () => {
  const { group, radios, onValueChange } = renderSegmented()
  expect(group).not.toBeNull()
  expect(radios).toHaveLength(5)
  expect(radios[1].getAttribute('aria-checked')).toBe('true')
  const indicator = group!.querySelector<HTMLElement>('[data-effort-pill-indicator]')!
  expect(indicator.style.transform).toContain('translateX(')

  fireEvent.click(radios[3])
  expect(onValueChange).toHaveBeenLastCalledWith('xhigh')

  fireEvent.keyDown(radios[1], { key: 'ArrowRight' })
  expect(onValueChange).toHaveBeenLastCalledWith('high')
  fireEvent.keyDown(radios[1], { key: 'ArrowLeft' })
  expect(onValueChange).toHaveBeenLastCalledWith('low')
  fireEvent.keyDown(radios[1], { key: 'End' })
  expect(onValueChange).toHaveBeenLastCalledWith('max')
  fireEvent.keyDown(radios[1], { key: 'Home' })
  expect(onValueChange).toHaveBeenLastCalledWith('low')
})

it('turns Ultracode off when the dimmed active level is clicked again', () => {
  const { radios, onValueChange } = renderSegmented({ dimmed: true })
  fireEvent.click(radios[1])
  expect(onValueChange).toHaveBeenCalledWith('medium')
})

it('holds the picked stop and ignores new input while busy', () => {
  const onValueChange = vi.fn()
  const props = {
    stops: STOPS,
    value: 'low',
    onValueChange,
    ariaLabel: 'Effort'
  }
  const { rerender } = render(<NativeChatEffortSlider {...props} />)
  fireEvent.click(screen.getAllByRole('radio')[3])
  expect(onValueChange).toHaveBeenCalledWith('xhigh')

  rerender(<NativeChatEffortSlider {...props} busy />)
  expect(screen.getAllByRole('radio')[3].getAttribute('aria-checked')).toBe('true')
  onValueChange.mockClear()
  fireEvent.keyDown(screen.getAllByRole('radio')[3], { key: 'ArrowLeft' })
  fireEvent.click(screen.getAllByRole('radio')[0])
  expect(onValueChange).not.toHaveBeenCalled()
})

it('paints only with theme tokens, so theme plugins recolor it', () => {
  const { group } = renderSegmented()
  const elements = [group!, ...group!.querySelectorAll('*')]
  const colorUtility =
    /^(?:[^:\s]+:)*(?:bg|text|ring|outline|border|shadow|inset-ring)-([a-z-]+?)(?:\/\d+)?$/
  const tokens = new Set(['background', 'accent', 'ring', 'foreground', 'muted-foreground'])
  const nonColor =
    /^(?:none|sm|md|xs|lg|\d|offset|hidden|\[|x-|y-|t$|b$|l$|r$)|^(?:transparent|current)$/
  for (const element of elements) {
    const style = element.getAttribute('style') ?? ''
    expect(style).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|hsl|oklch|color-mix/i)
    for (const cls of (element.getAttribute('class') ?? '').split(/\s+/)) {
      const color = colorUtility.exec(cls)?.[1]
      if (color && !nonColor.test(color)) {
        expect(tokens, `${cls} on ${element.tagName}`).toContain(color)
      }
    }
  }
})

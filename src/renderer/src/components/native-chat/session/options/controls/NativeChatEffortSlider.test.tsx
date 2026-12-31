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

// The first and last stops sit 9px inside a 218px track, so each of the five is 50px from the next.
const STOP_X = [9, 59, 109, 159, 209]

function track(): HTMLElement {
  const slider = screen.getByRole('slider', { name: 'Effort' })
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 218, 24))
  slider.setPointerCapture = vi.fn()
  return slider
}

function press(slider: HTMLElement, from: number, to = from): void {
  fireEvent.pointerDown(slider, { clientX: from, button: 0, pointerId: 1 })
  if (to !== from) {
    fireEvent.pointerMove(slider, { clientX: to, pointerId: 1 })
  }
  fireEvent.pointerUp(slider, { clientX: to, pointerId: 1 })
}

function reduceMotion(): void {
  vi.spyOn(window, 'matchMedia').mockImplementation((query): MediaQueryList =>
    Object.assign(new EventTarget(), {
      matches: query.includes('reduce'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn()
    })
  )
}

const thumbAt = (slider: HTMLElement): string =>
  slider.querySelector<HTMLElement>('[data-effort-carrier]')!.style.transform

function renderSlider(props: Partial<Parameters<typeof NativeChatEffortSlider>[0]> = {}) {
  const onValueChange = vi.fn()
  const { container, rerender } = render(
    <NativeChatEffortSlider
      stops={STOPS}
      value="medium"
      onValueChange={onValueChange}
      ariaLabel="Effort"
      {...props}
    />
  )
  return { onValueChange, container, rerender, slider: track() }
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

it('keeps the bare track in place, taking no input, for a model without levels', () => {
  const { slider, onValueChange, container } = renderSlider({
    stops: [],
    value: undefined,
    note: 'Not configurable for this model'
  })
  expect(slider.getAttribute('aria-disabled')).toBe('true')
  expect(slider.tabIndex).toBe(-1)
  expect(slider.getAttribute('aria-valuetext')).toBe('Not configurable for this model')
  expect(container.querySelector('[data-effort-readout]')?.textContent).toBe('—')
  expect(slider.querySelector('.effort-slider-thumb')).toBeNull()
  press(slider, STOP_X[3])
  fireEvent.keyDown(slider, { key: 'End' })
  expect(onValueChange).not.toHaveBeenCalled()
})

it('shows a level it cannot change', () => {
  const { slider, onValueChange, container } = renderSlider({ disabled: true })
  expect(slider.getAttribute('aria-disabled')).toBe('true')
  expect(slider.getAttribute('aria-valuetext')).toBe('Med')
  expect(container.querySelector('[data-effort-readout]')?.textContent).toBe('Med')
  press(slider, STOP_X[3])
  expect(onValueChange).not.toHaveBeenCalled()
})

it('names its level in full, with its place among the others', () => {
  const { slider, container } = renderSlider({
    stops: [level('low', 'Low'), { value: 'xhigh', label: 'XHigh', name: 'Extra high' }],
    value: 'xhigh'
  })
  expect(slider.getAttribute('aria-valuetext')).toBe('Extra high')
  expect(slider.getAttribute('aria-valuenow')).toBe('1')
  expect(slider.getAttribute('aria-valuemax')).toBe('1')
  expect(container.textContent).toContain('2 / 2')
})

it('picks the stop nearest a click', () => {
  const { slider, onValueChange } = renderSlider()
  press(slider, STOP_X[3] - 20)
  expect(onValueChange.mock.calls).toEqual([['xhigh']])
})

it('follows a drag stop by stop and sets the level once, on release', () => {
  reduceMotion()
  const { slider, onValueChange, container } = renderSlider()
  fireEvent.pointerDown(slider, { clientX: STOP_X[1], button: 0, pointerId: 1 })
  fireEvent.pointerMove(slider, { clientX: STOP_X[2], pointerId: 1 })
  expect(container.querySelector('[data-effort-readout]')?.textContent).toBe('High')
  expect(slider.getAttribute('aria-valuetext')).toBe('High')
  fireEvent.pointerMove(slider, { clientX: 900, pointerId: 1 })
  expect(container.querySelector('[data-effort-readout]')?.textContent).toBe('Max')
  expect(onValueChange).not.toHaveBeenCalled()
  fireEvent.pointerUp(slider, { clientX: 900, pointerId: 1 })
  expect(onValueChange.mock.calls).toEqual([['max']])
})

it('returns to its level when a drag ends where it began or is cancelled', () => {
  reduceMotion()
  const { slider, onValueChange } = renderSlider()
  const rest = thumbAt(slider)
  press(slider, STOP_X[1], STOP_X[1] + 15)
  expect(thumbAt(slider)).toBe(rest)
  fireEvent.pointerDown(slider, { clientX: STOP_X[4], button: 0, pointerId: 1 })
  expect(thumbAt(slider)).not.toBe(rest)
  fireEvent.pointerCancel(slider, { pointerId: 1 })
  expect(thumbAt(slider)).toBe(rest)
  expect(onValueChange).not.toHaveBeenCalled()
})

it('draws the thumb, readout and level under the pointer during the move itself', () => {
  const { slider, container } = renderSlider({ value: 'low' })
  fireEvent.pointerDown(slider, { clientX: STOP_X[0], button: 0, pointerId: 1 })
  for (const [clientX, percent, label] of [
    [STOP_X[4], '100.000%', 'Max'],
    [STOP_X[1] + 10, '30.000%', 'Med'],
    [STOP_X[3], '75.000%', 'XHigh']
  ] as const) {
    fireEvent.pointerMove(slider, { clientX, pointerId: 1 })
    expect(thumbAt(slider)).toContain(`translate3d(${percent}`)
    expect(container.querySelector('[data-effort-readout]')?.textContent).toBe(label)
    expect(slider.getAttribute('aria-valuetext')).toBe(label)
  }
})

it('ignores a second pointer while the first holds the thumb', () => {
  reduceMotion()
  const { slider, onValueChange } = renderSlider()
  fireEvent.pointerDown(slider, { clientX: STOP_X[1], button: 0, pointerId: 1 })
  fireEvent.pointerMove(slider, { clientX: STOP_X[2], pointerId: 1 })
  const second = { clientX: STOP_X[4], button: 0, pointerId: 2 }
  fireEvent.pointerDown(slider, second)
  fireEvent.pointerMove(slider, second)
  fireEvent.pointerUp(slider, second)
  fireEvent.pointerCancel(slider, second)
  fireEvent.lostPointerCapture(slider, second)
  expect(slider.getAttribute('aria-valuetext')).toBe('High')
  expect(onValueChange).not.toHaveBeenCalled()
  fireEvent.pointerUp(slider, { clientX: STOP_X[2], pointerId: 1 })
  expect(onValueChange.mock.calls).toEqual([['high']])
})

it('lets go without picking when it loses the pointer, and takes keys again', () => {
  reduceMotion()
  const { slider, onValueChange } = renderSlider()
  const rest = thumbAt(slider)
  fireEvent.pointerDown(slider, { clientX: STOP_X[4], button: 0, pointerId: 1 })
  fireEvent.lostPointerCapture(slider, { pointerId: 1 })
  expect(thumbAt(slider)).toBe(rest)
  expect(slider.getAttribute('aria-valuetext')).toBe('Med')
  fireEvent.pointerUp(slider, { clientX: STOP_X[4], pointerId: 1 })
  expect(onValueChange).not.toHaveBeenCalled()
  fireEvent.keyDown(slider, { key: 'ArrowRight' })
  expect(onValueChange.mock.calls).toEqual([['high']])
})

it('lets go without picking when its pointer goes up somewhere else', () => {
  const { slider, onValueChange } = renderSlider()
  fireEvent.pointerDown(slider, { clientX: STOP_X[4], button: 0, pointerId: 1 })
  fireEvent.pointerUp(document.body, { pointerId: 2 })
  expect(slider.getAttribute('aria-valuetext')).toBe('Max')
  fireEvent.pointerUp(document.body, { pointerId: 1 })
  expect(slider.getAttribute('aria-valuetext')).toBe('Med')
  expect(onValueChange).not.toHaveBeenCalled()
})

it.each([
  ['turned off', { disabled: true }],
  ['given other levels', { stops: STOPS.slice(0, 3) }]
])('lets go when it is %s mid-drag', (_, change) => {
  reduceMotion()
  const onValueChange = vi.fn()
  const props = { stops: STOPS, value: 'medium', onValueChange, ariaLabel: 'Effort' }
  const { rerender } = render(<NativeChatEffortSlider {...props} />)
  const slider = track()
  slider.hasPointerCapture = () => true
  const release = vi.fn()
  slider.releasePointerCapture = release
  fireEvent.pointerDown(slider, { clientX: STOP_X[4], button: 0, pointerId: 7 })
  rerender(<NativeChatEffortSlider {...props} {...change} />)
  expect(release).toHaveBeenCalledWith(7)
  expect(slider.getAttribute('aria-valuetext')).toBe('Med')
  rerender(<NativeChatEffortSlider {...props} />)
  expect(slider.getAttribute('aria-valuetext')).toBe('Med')
  expect(thumbAt(slider)).toContain('25.000%')
  fireEvent.pointerUp(slider, { clientX: STOP_X[4], pointerId: 7 })
  expect(onValueChange).not.toHaveBeenCalled()
  fireEvent.keyDown(slider, { key: 'ArrowLeft' })
  expect(onValueChange.mock.calls).toEqual([['low']])
})

it('leaves no animation running when it goes away mid-drag', () => {
  const frames = new Set<number>()
  let id = 0
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => {
    frames.add((id += 1))
    return id
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frame) => {
    frames.delete(frame)
  })
  const { slider } = renderSlider()
  slider.hasPointerCapture = () => true
  const release = vi.fn()
  slider.releasePointerCapture = release
  fireEvent.pointerDown(slider, { clientX: STOP_X[4], button: 0, pointerId: 1 })
  expect(frames.size).toBe(1)
  cleanup()
  expect(frames.size).toBe(0)
  expect(release).toHaveBeenCalledWith(1)
})

it('steps with the arrow keys and jumps with Home and End', () => {
  const { slider, onValueChange } = renderSlider()
  const picked = (key: string): string => {
    onValueChange.mockClear()
    fireEvent.keyDown(slider, { key })
    return onValueChange.mock.calls[0]?.[0]
  }
  expect(['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'Home', 'End'].map(picked)).toEqual([
    'high',
    'high',
    'low',
    'low',
    'low',
    'max'
  ])
})

it('jumps straight to a new level with reduced motion, and glides there otherwise', () => {
  const props = { stops: STOPS, onValueChange: () => {}, ariaLabel: 'Effort' }
  const { rerender, slider } = renderSlider({ value: 'low' })
  expect(thumbAt(slider)).toContain('0.000%')
  rerender(<NativeChatEffortSlider {...props} value="max" />)
  expect(thumbAt(slider)).toContain('0.000%')
  cleanup()

  reduceMotion()
  const still = renderSlider({ value: 'low' })
  still.rerender(<NativeChatEffortSlider {...props} value="max" />)
  expect(thumbAt(still.slider)).toContain('100.000%')
})

it('draws another model’s levels in place rather than sliding to them', () => {
  const { rerender, slider } = renderSlider({ value: 'low' })
  rerender(
    <NativeChatEffortSlider
      stops={STOPS.slice(0, 3)}
      value="high"
      onValueChange={() => {}}
      ariaLabel="Effort"
    />
  )
  expect(thumbAt(slider)).toContain('100.000%')
})

it('turns Ultracode off when the dimmed active level is clicked again', () => {
  const { slider, onValueChange } = renderSlider({ dimmed: true })
  press(slider, STOP_X[1])
  expect(onValueChange).toHaveBeenCalledWith('medium')
})

it('holds the picked stop and ignores new input while busy', () => {
  const onValueChange = vi.fn()
  const props = { stops: STOPS, value: 'low', onValueChange, ariaLabel: 'Effort' }
  const { rerender } = render(<NativeChatEffortSlider {...props} />)
  press(track(), STOP_X[3])
  expect(onValueChange).toHaveBeenCalledWith('xhigh')

  rerender(<NativeChatEffortSlider {...props} busy />)
  const slider = track()
  expect(slider.getAttribute('aria-valuetext')).toBe('XHigh')
  onValueChange.mockClear()
  fireEvent.keyDown(slider, { key: 'ArrowLeft' })
  press(slider, STOP_X[0])
  expect(onValueChange).not.toHaveBeenCalled()
})

it('paints only with theme tokens, so theme plugins recolor it', () => {
  const { container } = renderSlider()
  const elements = [...container.querySelectorAll('*')]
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

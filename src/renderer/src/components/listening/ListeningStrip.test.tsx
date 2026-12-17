// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ListeningStrip } from './ListeningStrip'
import {
  appendListening,
  beginListening,
  changeListening,
  clearListening,
  useListening
} from './listening-store'

vi.mock('./use-start-listening', () => ({ useStartListening: () => vi.fn() }))

const session = {
  id: 'chat',
  bot: makeTestBot(),
  source: 'Record all',
  bundle: ':record-all:',
  ai: 'Gemini 4 Neon',
  mic: true,
  generation: 0
}

afterEach(() => {
  cleanup()
  clearListening()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function mount() {
  beginListening(session)
  appendListening(useListening.getState().active!.run)
  const page = render(
    <TooltipProvider>
      <ListeningStrip id={session.id} />
    </TooltipProvider>
  )
  const capsule = page.getByRole('region', { name: 'Listening controls' })
  return { page, capsule }
}

it('anchors the fixed row inside the pane independently of caption measurements', () => {
  const css = readFileSync(join(import.meta.dirname, 'listening.css'), 'utf8')
  const row = css.match(/\[data-listening-capsule\]\s*\{([^}]+)\}/)?.[1]
  expect(row).toContain('width: min(614px, 100%)')
  expect(row).toContain('height: 46px')
  expect(row).toContain('white-space: nowrap')
  expect(css).toContain('padding-block-end: 70px')
  expect(css).toContain('inset: calc(12px + var(--native-chat-find-top-inset, 0px)) 12px 12px')
  expect(css).not.toContain('--listening-height')
})

it('keeps one row, transport slots and a frozen end time through speech, pause and stop', () => {
  vi.useFakeTimers()
  const { page, capsule } = mount()
  const caption = page.getByText('Waiting for speech')
  const clock = page.getByText('00:00')
  const transcript = page.getByRole('button', { name: 'Transcript' })
  expect(clock.classList.contains('tabular-nums')).toBe(true)
  const active = useListening.getState().active!
  for (const preview of ['Hello', 'very long speech '.repeat(100)]) {
    act(() => useListening.setState({ active: { ...active, preview } }))
    expect(caption.textContent).toBe(preview)
    expect(caption.classList.contains('truncate')).toBe(true)
    expect(capsule.contains(transcript)).toBe(true)
    expect(capsule.parentElement?.parentElement?.style.getPropertyValue('--listening-height')).toBe(
      ''
    )
  }
  fireEvent.click(page.getByRole('button', { name: 'Show source and model' }))
  expect(caption.textContent).toBe('Record all · Gemini 4 Neon')
  expect(capsule.querySelector('[title]')).toBeNull()
  fireEvent.click(page.getByRole('button', { name: 'Show live caption' }))
  expect(caption.textContent).toBe('very long speech '.repeat(100))
  act(() => vi.advanceTimersByTime(60_000))
  expect(clock.textContent).toBe('01:00')
  fireEvent.click(page.getByRole('button', { name: 'Pause listening' }))
  act(() => vi.advanceTimersByTime(2000))
  fireEvent.click(page.getByRole('button', { name: 'Stop listening' }))
  expect(clock.textContent).toBe('01:00')
  expect(caption.textContent).toBe('Record all · Gemini 4 Neon')
  expect(page.getByRole('button', { name: 'Restart listening' })).toBeTruthy()
  expect(page.getByRole('button', { name: 'Transcript' })).toBe(transcript)
  expect(useListening.getState().threads.chat?.timeline).toEqual([])
})

function draggable() {
  let resize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    }
  )
  const { page, capsule } = mount()
  const area = capsule.parentElement!
  const size = { width: 1014, height: 646 }
  Object.defineProperties(area, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height }
  })
  Object.defineProperties(capsule, { offsetWidth: { value: 614 }, offsetHeight: { value: 46 } })
  capsule.setPointerCapture = vi.fn()
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: 0 }
  const move = (clientX: number, clientY: number) =>
    fireEvent.pointerMove(capsule, { ...pointer, clientX, clientY })
  const start = () => fireEvent.pointerDown(capsule, pointer)
  const finish = () => fireEvent.pointerUp(capsule, pointer)
  return { page, capsule, size, start, move, finish, pointer, resize: () => resize() }
}

it('ignores button presses, starts dragging at four pixels and clamps to the 12px inset area on resize', () => {
  const { page, capsule, size, start, move, finish, pointer, resize } = draggable()
  const toggle = page.getByRole('button', { name: 'Float' })
  fireEvent.pointerDown(toggle, pointer)
  move(15, 15)
  finish()
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(capsule.setPointerCapture).not.toHaveBeenCalled()
  start()
  expect(capsule.setPointerCapture).toHaveBeenCalledWith(1)
  move(3, 0)
  expect(capsule.style.transform).toBe('')
  move(4, 0)
  expect(capsule.dataset.dragging).toBe('true')
  move(-10, -50)
  expect(capsule.style.transform).toBe('translate3d(0px, 0px, 0)')
  move(900, 700)
  finish()
  expect(capsule.dataset.dragging).toBeUndefined()
  expect(useListening.getState().threads.chat?.position).toEqual({ x: 400, y: 600 })
  size.width = 820
  size.height = 470
  resize()
  expect(capsule.style.transform).toBe('translate3d(206px, 424px, 0)')
})

it('keeps position across live ticks, Float, restart and remount, with distinct positions per chat', () => {
  const { page, capsule, start, move, finish } = draggable()
  start()
  move(22, 66)
  finish()
  const active = useListening.getState().active!
  act(() => useListening.setState({ active: { ...active, preview: 'New sentence' } }))
  for (const command of ['float', 'float', 'pause', 'stop'] as const) {
    act(() => changeListening('chat', command))
  }
  act(() => beginListening(session))
  expect(capsule.style.transform).toBe('translate3d(22px, 66px, 0)')
  act(() => changeListening('chat', 'stop'))
  act(() => beginListening({ ...session, id: 'other' }))
  expect(useListening.getState().threads.other?.position).toBeUndefined()
  act(() => changeListening('other', 'stop'))
  page.unmount()
  const next = draggable()
  next.resize()
  expect(next.capsule.style.transform).toBe('translate3d(22px, 66px, 0)')
  fireEvent.doubleClick(next.capsule.querySelector('[data-listening-grip]')!)
  expect(next.capsule.style.transform).toBe('')
  expect(useListening.getState().threads.chat?.position).toBeUndefined()
})

it.each([
  [230, 584, true],
  [169, 600, false],
  [200, 583, false]
] as const)('snaps only inside the bottom-center zone at %i, %i', (x, y, snap) => {
  const { start, move, finish } = draggable()
  start()
  move(x, y)
  finish()
  expect(useListening.getState().threads.chat?.position).toEqual(snap ? undefined : { x, y })
})

it('keeps evaluation controls in the capsule and cancellation visible after stop', () => {
  const { page, capsule } = mount()
  const active = useListening.getState().active!
  act(() => useListening.setState({ active: { ...active, stage: 'provisional' } }))
  expect(capsule.textContent).toContain('Previewing')
  expect(useListening.getState().threads.chat?.rows).toEqual([])
  act(() => useListening.setState({ active: { ...active, stage: 'unavailable' } }))
  expect(capsule.contains(page.getByRole('button', { name: 'Retry' }))).toBe(true)
  act(() => useListening.setState({ active: { ...active, stage: 'delayed' } }))
  expect(capsule.contains(page.getByRole('button', { name: 'Cancel' }))).toBe(true)
  act(() => changeListening('chat', 'stop'))
  expect(capsule.textContent).toContain('Canceled')
  expect(page.queryByRole('button', { name: 'Cancel' })).toBeNull()
})

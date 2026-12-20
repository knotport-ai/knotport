// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLiveVoiceWaveform } from './use-live-voice-waveform'

const settledSamples: number[] = []

function setup(reducedMotion: boolean) {
  const context = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    fillStyle: ''
  }
  const proto = HTMLCanvasElement.prototype
  Object.defineProperty(proto, 'getContext', { configurable: true, value: () => context })
  vi.spyOn(proto, 'clientWidth', 'get').mockReturnValue(70)
  vi.spyOn(proto, 'clientHeight', 'get').mockReturnValue(28)
  vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2)
  const motion = Object.assign(new EventTarget(), { matches: reducedMotion })
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => motion })
  const callbacks = new Map<number, FrameRequestCallback>()
  let frameId = 0
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callbacks.set(++frameId, callback)
    return frameId
  })
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    callbacks.delete(id)
  })
  const advance = (timestamp: number): void => {
    const current = [...callbacks]
    callbacks.clear()
    for (const [, call] of current) {
      call(timestamp)
    }
  }
  const renders = vi.fn()
  const readLevel = vi.fn(() => 0.18)
  function Probe({ live }: { live: boolean }): React.JSX.Element {
    renders()
    const ref = useLiveVoiceWaveform(live, readLevel, settledSamples)
    return <canvas data-testid="waveform" ref={ref} />
  }
  const view = render(<Probe live />)
  return {
    ...view,
    Probe,
    renders,
    context,
    callbacks,
    request,
    cancel,
    motion,
    advance,
    readLevel
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('live recording waveform', () => {
  it('advances once per frame at fractional positions and releases the scaled bitmap on unmount', () => {
    const { context, advance, renders, getByTestId, readLevel, callbacks, cancel, unmount } =
      setup(false)
    const canvas = getByTestId('waveform')
    expect(canvas).toMatchObject({ width: 140, height: 56 })
    expect(context.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0)
    context.roundRect.mockClear()
    advance(0)
    const firstX = context.roundRect.mock.calls[0]?.[0]
    context.roundRect.mockClear()
    advance(1000 / 60)
    expect(context.roundRect.mock.calls[0]?.[0]).toBeLessThan(firstX)
    advance(2000 / 60)
    advance(3000 / 60)
    expect(context.roundRect.mock.calls.some(([, , , height]) => height > 3.5)).toBe(true)
    expect(readLevel).toHaveBeenCalledTimes(4)
    expect(renders).toHaveBeenCalledTimes(1)
    expect(callbacks.size).toBe(1)
    unmount()
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(callbacks.size).toBe(0)
    expect(canvas).toMatchObject({ width: 0, height: 0 })
  })

  it('paints static dots for reduced motion and responds to preference changes and stop', () => {
    const { request, context, readLevel, callbacks, motion, rerender, Probe } = setup(true)
    expect(request).not.toHaveBeenCalled()
    expect(readLevel).not.toHaveBeenCalled()
    expect(context.roundRect).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      3.5,
      3.5,
      1.75
    )
    motion.matches = false
    motion.dispatchEvent(new Event('change'))
    expect(callbacks.size).toBe(1)
    rerender(<Probe live={false} />)
    expect(callbacks.size).toBe(0)
  })
})

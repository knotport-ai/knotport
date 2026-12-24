// @vitest-environment happy-dom
import type React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let frames: ((at: number) => void)[] = []

beforeEach(() => {
  vi.resetModules()
  frames = []
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (step: (at: number) => void) => frames.push(step))
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

function run(ms: number): number {
  let drawn = 0
  for (let passed = 0; passed < ms; passed += 10) {
    vi.advanceTimersByTime(10)
    const due = frames.splice(0)
    drawn += due.length
    due.forEach((step) => step(performance.now()))
  }
  return drawn
}

async function startLoop(iterations = Infinity) {
  const { handlePacedLoopStart } = await import('./paced-loops')
  const target = document.createElement('span')
  document.body.append(target)
  const animation = Object.assign(new EventTarget(), {
    animationName: 'sway',
    currentTime: 0,
    pause: vi.fn(),
    effect: { getTiming: () => ({ iterations }) }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the loop uses only the members defined above.
  target.getAnimations = () => [animation as unknown as Animation]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only the target and the animation name.
  handlePacedLoopStart({ target, animationName: 'sway' } as unknown as React.AnimationEvent)
  return { target, animation }
}

it('keeps a loop on time while drawing about thirty frames a second', async () => {
  const { animation } = await startLoop()
  const drawn = run(1000)
  expect(animation.pause).toHaveBeenCalledOnce()
  expect(animation.currentTime).toBeGreaterThan(900)
  expect(drawn).toBeLessThan(40)
})

it('holds a loop that is scrolled away without asking for frames, then goes on', async () => {
  const { target, animation } = await startLoop()
  run(100)
  target.setAttribute('data-animation-offscreen', '')
  run(100)
  const held = animation.currentTime
  expect(run(1000)).toBe(0)
  expect(animation.currentTime).toBe(held)
  target.removeAttribute('data-animation-offscreen')
  run(600)
  expect(animation.currentTime).toBeGreaterThan(held)
})

it('lets go of a loop its styles have ended, and leaves finite animations alone', async () => {
  const { animation } = await startLoop()
  run(100)
  animation.dispatchEvent(new Event('cancel'))
  const last = animation.currentTime
  run(500)
  expect(animation.currentTime).toBe(last)
  const once = await startLoop(1)
  expect(once.animation.pause).not.toHaveBeenCalled()
})

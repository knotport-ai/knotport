import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { playFromFirstFrame } from './motion-tokens'

let frames: FrameRequestCallback[] = []
const nextFrame = (): void => {
  for (const callback of frames.splice(0)) {
    callback(0)
  }
}

beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
})
afterEach(() => vi.unstubAllGlobals())

function heldAnimation(): { animation: Animation; state: { playState: string }; play: () => void } {
  const state = { playState: 'running' }
  const play = vi.fn()
  const pause = (): void => {
    state.playState = 'paused'
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the helper uses only these members.
  const animation = Object.assign(state, { play, pause }) as unknown as Animation
  return { animation, state, play }
}

it('holds the first keyframe until it has been painted', () => {
  const { animation, state, play } = heldAnimation()
  playFromFirstFrame(animation)
  expect(state.playState).toBe('paused')
  nextFrame()
  expect(play).not.toHaveBeenCalled()
  nextFrame()
  expect(play).toHaveBeenCalledOnce()
})

it('does not restart an animation that was cancelled while held', () => {
  const { animation, state, play } = heldAnimation()
  playFromFirstFrame(animation)
  state.playState = 'idle'
  nextFrame()
  nextFrame()
  expect(play).not.toHaveBeenCalled()
})

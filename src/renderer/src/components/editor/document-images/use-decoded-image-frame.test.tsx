// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearDecodedImages, preloadDecodedImage } from './decoded-image-cache'
import { stubImageDecoding } from './decoded-image-cache.test-fixture'
import {
  IMAGE_FRAME_GRACE_MS,
  useAdjacentImagePreload,
  useDecodedImageFrame,
  type ImagePreload
} from './use-decoded-image-frame'

let decoding: ReturnType<typeof stubImageDecoding>

beforeEach(() => {
  decoding = stubImageDecoding()
})

afterEach(() => {
  clearDecodedImages()
  vi.restoreAllMocks()
})

// Reads and decodes settle over a few promise turns: a macrotask lets them all through.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

type Request = { key: string; src: string | null; meta: string; active?: boolean }

function renderFrames(first: Request) {
  return renderHook((request: Request) => useDecodedImageFrame(request), { initialProps: first })
}

it('keeps the shown picture until the next one is decoded, then swaps it with its meta in one commit', async () => {
  const view = renderFrames({ key: 'a', src: 'blob:a', meta: '1 / 2' })
  await settle()
  expect(view.result.current.frame).toMatchObject({ key: 'a', src: 'blob:a', meta: '1 / 2' })

  decoding.hold('blob:b')
  view.rerender({ key: 'b', src: 'blob:b', meta: '2 / 2' })
  await settle()
  // Still the first picture, with its own position: never a mix of the two.
  expect(view.result.current.frame).toMatchObject({ key: 'a', src: 'blob:a', meta: '1 / 2' })
  expect(view.result.current.settled).toBe(false)

  decoding.finish('blob:b')
  await settle()
  expect(view.result.current.frame).toMatchObject({ key: 'b', src: 'blob:b', meta: '2 / 2' })
  expect(view.result.current.frame?.size).toEqual({ width: 10, height: 10 })
})

it('drops a decode that a later step overtook', async () => {
  const view = renderFrames({ key: 'a', src: 'blob:a', meta: 'a' })
  await settle()
  decoding.hold('blob:b')
  decoding.hold('blob:c')
  view.rerender({ key: 'b', src: 'blob:b', meta: 'b' })
  view.rerender({ key: 'c', src: 'blob:c', meta: 'c' })
  decoding.finish('blob:c')
  await settle()
  expect(view.result.current.frame?.key).toBe('c')
  // b finishing late must not replace the image the user stepped on to.
  decoding.finish('blob:b')
  await settle()
  expect(view.result.current.frame?.key).toBe('c')
})

it('swaps in a picture decoded ahead in the very render that asks for it', async () => {
  const view = renderFrames({ key: 'a', src: 'blob:a', meta: 'a' })
  await settle()
  await act(() => preloadDecodedImage('blob:b'))
  view.rerender({ key: 'b', src: 'blob:b', meta: 'b' })
  // No awaiting: the step commits with the picture already in place.
  expect(view.result.current.frame).toMatchObject({ key: 'b', src: 'blob:b', meta: 'b' })
  expect(view.result.current.settled).toBe(true)
})

it('shows the fallback for a picture still loading only after the grace time', async () => {
  const view = renderFrames({ key: 'a', src: 'blob:a', meta: 'a' })
  await settle()
  decoding.hold('blob:b')
  view.rerender({ key: 'b', src: 'blob:b', meta: 'b' })
  await act(() => new Promise((resolve) => setTimeout(resolve, IMAGE_FRAME_GRACE_MS / 2)))
  expect(view.result.current.frame?.key).toBe('a')
  await act(() => new Promise((resolve) => setTimeout(resolve, IMAGE_FRAME_GRACE_MS)))
  expect(view.result.current.frame).toMatchObject({ key: 'b', image: null, failed: false })
  decoding.finish('blob:b')
  await settle()
  expect(view.result.current.frame).toMatchObject({ key: 'b', src: 'blob:b', failed: false })
})

it('marks a picture that will not decode as failed at once, with no picture', async () => {
  decoding.breakWhen((src) => src === 'blob:broken')
  const view = renderFrames({ key: 'a', src: 'blob:a', meta: 'a' })
  await settle()
  view.rerender({ key: 'broken', src: 'blob:broken', meta: 'broken' })
  await settle()
  expect(view.result.current.frame).toMatchObject({
    key: 'broken',
    src: null,
    image: null,
    failed: true,
    meta: 'broken'
  })
})

it('drops its frames while closed, so reopening never shows a stale one', async () => {
  const view = renderFrames({ key: 'a', src: 'blob:a', meta: 'a' })
  await settle()
  view.rerender({ key: 'a', src: 'blob:a', meta: 'a', active: false })
  expect(view.result.current).toEqual({ frame: null, settled: false })
})

function preload(key: string, log: string[]): ImagePreload {
  return {
    key,
    resolve: () => `blob:${key}`,
    lease: () => {
      log.push(`take ${key}`)
      return () => log.push(`release ${key}`)
    }
  }
}

it('takes new leases before letting old ones go, keeps shared ones, and releases all on close', async () => {
  const log: string[] = []
  const view = renderHook(
    (keys: string[]) => useAdjacentImagePreload(keys.map((key) => preload(key, log))),
    { initialProps: ['b', 'a', 'c'] }
  )
  expect(log).toEqual(['take b', 'take a', 'take c'])
  log.length = 0
  // Step on to c: b and c stay pinned throughout; d is taken before a is let go.
  view.rerender(['c', 'b', 'd'])
  expect(log).toEqual(['take d', 'release a'])
  log.length = 0
  view.unmount()
  expect(log.sort()).toEqual(['release b', 'release c', 'release d'])
})

it('decodes the neighbors ahead', async () => {
  const log: string[] = []
  renderHook(() => useAdjacentImagePreload([preload('a', log), preload('b', log)]))
  await settle()
  const view = renderFrames({ key: 'b', src: 'blob:b', meta: 'b' })
  // Decoded ahead: shown in the first render, no wait.
  expect(view.result.current.frame?.key).toBe('b')
})

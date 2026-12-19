import { vi } from 'vitest'
import { clearDecodedImages } from './decoded-image-cache'

/** happy-dom paints nothing, so off-screen decodes are played here: every picture decodes at once
 *  as 10×10, unless a test holds it (it stays on its way until finished) or breaks it (it fails). */
export function stubImageDecoding(): {
  hold: (src: string) => void
  finish: (src: string) => void
  fail: (src: string) => void
  breakWhen: (broken: (src: string) => boolean) => void
} {
  clearDecodedImages()
  const holding = new Set<string>()
  const waiting = new Map<string, { resolve: () => void; reject: (error: unknown) => void }[]>()
  let broken: (src: string) => boolean = () => false
  const isBroken = (src: string): boolean => broken(src)
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(function (
    this: HTMLImageElement
  ) {
    const src = this.src
    if (isBroken(src)) {
      return Promise.reject(new DOMException('Not a picture', 'EncodingError'))
    }
    if (!holding.has(src)) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      waiting.set(src, [...(waiting.get(src) ?? []), { resolve, reject }])
    })
  })
  const side = function (this: HTMLImageElement): number {
    return this.src && !isBroken(this.src) ? 10 : 0
  }
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(side)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockImplementation(side)
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(function (
    this: HTMLImageElement
  ) {
    return !holding.has(this.src)
  })
  const settle = (src: string, outcome: 'resolve' | 'reject'): void => {
    holding.delete(src)
    for (const pending of waiting.get(src) ?? []) {
      if (outcome === 'resolve') {
        pending.resolve()
      } else {
        pending.reject(new DOMException('Not a picture', 'EncodingError'))
      }
    }
    waiting.delete(src)
  }
  return {
    hold: (src) => holding.add(src),
    finish: (src) => settle(src, 'resolve'),
    fail: (src) => {
      const before = broken
      broken = (candidate) => candidate === src || before(candidate)
      settle(src, 'reject')
    },
    breakWhen: (next) => {
      broken = next
    }
  }
}

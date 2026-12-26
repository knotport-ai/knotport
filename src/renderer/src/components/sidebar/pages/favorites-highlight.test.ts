// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FavoritesHighlight } from './favorites-highlight'

type Box = { left: number; top: number }

let now = 0
let frames: FrameRequestCallback[] = []
const flush = (ms = 16): void => {
  now += ms
  const due = frames
  frames = []
  for (const frame of due) {
    frame(now)
  }
}
const settle = (): void => {
  for (let i = 0; i < 80; i++) {
    flush()
  }
}

/** A grid of tiles 60 px wide; `laidOut` is the slot, `drawn` where a drag shows it. */
function grid(keys: string[]): {
  root: HTMLElement
  element: HTMLElement
  tile: (key: string) => { laidOut: Box; drawn: Box }
} {
  const root = document.createElement('div')
  const element = document.createElement('span')
  root.append(element)
  const boxes = new Map<string, { laidOut: Box; drawn: Box }>()
  keys.forEach((key, index) => {
    const tile = document.createElement('button')
    tile.dataset.sidebarFavorite = key
    const box = {
      laidOut: { left: (index % 4) * 60, top: Math.floor(index / 4) * 58 },
      drawn: { left: (index % 4) * 60, top: Math.floor(index / 4) * 58 }
    }
    boxes.set(key, box)
    Object.defineProperties(tile, {
      offsetLeft: { get: () => box.laidOut.left },
      offsetTop: { get: () => box.laidOut.top },
      offsetWidth: { get: () => 60 }
    })
    tile.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 100 + box.drawn.left, y: 40 + box.drawn.top, width: 60, height: 58 })
    root.append(tile)
  })
  root.getBoundingClientRect = () => DOMRect.fromRect({ x: 100, y: 40, width: 240, height: 116 })
  return { root, element, tile: (key) => boxes.get(key)! }
}
const at = (element: HTMLElement): string => element.style.transform

beforeEach(() => {
  now = 1000
  frames = []
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('stays on its tile while a drag moves it, and lands with it', () => {
  const { root, element, tile } = grid(['a', 'b', 'c', 'd', 'e'])
  const highlight = new FavoritesHighlight(root, element, () => false)
  highlight.show('b')
  settle()
  expect(at(element)).toBe('translate(62.00px, 0.00px)')

  highlight.follow(true)
  tile('b').drawn = { left: 150, top: 40 }
  flush()
  expect(at(element)).toBe('translate(152.00px, 40.00px)')

  // Dropped in the second row: React lays it out there, and it slides into its slot.
  highlight.follow(false)
  tile('b').laidOut = { left: 60, top: 58 }
  highlight.show('b')
  tile('b').drawn = { left: 80, top: 50 }
  flush()
  expect(at(element)).toBe('translate(82.00px, 50.00px)')
  tile('b').drawn = { left: 60, top: 58 }
  settle()
  expect(at(element)).toBe('translate(62.00px, 58.00px)')
  expect(frames).toHaveLength(0)
})

it('follows an open tile that slides aside for another', () => {
  const { root, element, tile } = grid(['a', 'b', 'c'])
  const highlight = new FavoritesHighlight(root, element, () => false)
  highlight.show('c')
  settle()
  highlight.follow(true)
  tile('c').drawn = { left: 90, top: 0 }
  flush()
  expect(at(element)).toBe('translate(92.00px, 0.00px)')
  highlight.follow(false)
  tile('c').drawn = tile('c').laidOut
  settle()
  expect(at(element)).toBe('translate(122.00px, 0.00px)')
})

it('jumps with a tile moved from its menu, and still glides to another tile', () => {
  const { root, element, tile } = grid(['a', 'b', 'c'])
  const highlight = new FavoritesHighlight(root, element, () => false)
  highlight.show('a')
  settle()
  tile('a').laidOut = { left: 60, top: 0 }
  highlight.show('a')
  flush()
  expect(at(element)).toBe('translate(62.00px, 0.00px)')

  highlight.show('c')
  flush()
  expect(at(element)).not.toBe('translate(122.00px, 0.00px)')
  settle()
  expect(at(element)).toBe('translate(122.00px, 0.00px)')
})

it('lands at once under reduced motion', () => {
  const { root, element, tile } = grid(['a', 'b'])
  const highlight = new FavoritesHighlight(root, element, () => true)
  highlight.show('a')
  settle()
  highlight.follow(true)
  tile('a').drawn = { left: 30, top: 0 }
  flush()
  highlight.follow(false)
  tile('a').laidOut = { left: 60, top: 0 }
  highlight.show('a')
  flush()
  expect(at(element)).toBe('translate(62.00px, 0.00px)')
})

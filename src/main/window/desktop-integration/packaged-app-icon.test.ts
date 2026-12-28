import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import {
  APP_ICON_OPTIONS,
  DEFAULT_APP_ICON_ID
} from '../../../shared/app-lifecycle/identity/app-icon'

const root = resolve(import.meta.dirname, '../../../..')
const CELLS = 16

function readPng(path: string): PNG {
  return PNG.sync.read(readFileSync(join(root, path)))
}

/** Average colors of the middle cells of a square picture, clear of the rounded corners and the rim. */
function middleColors(png: PNG, inset = 0): number[] {
  const cell = (png.width - 2 * inset) / CELLS
  const colors: number[] = []
  for (let row = 2; row < CELLS - 2; row++) {
    for (let column = 2; column < CELLS - 2; column++) {
      const sums = [0, 0, 0]
      let count = 0
      for (let y = Math.ceil(inset + row * cell); y < inset + (row + 1) * cell; y++) {
        for (let x = Math.ceil(inset + column * cell); x < inset + (column + 1) * cell; x++) {
          const offset = (y * png.width + x) * 4
          sums.forEach((_, channel) => (sums[channel] += png.data[offset + channel]))
          count++
        }
      }
      colors.push(...sums.map((sum) => sum / count))
    }
  }
  return colors
}

function difference(a: number[], b: number[]): number {
  return a.reduce((total, value, index) => total + Math.abs(value - b[index]), 0) / a.length
}

/** The in-app icons sit on a 412px tile inside a 512px canvas. */
function closestIcon(path: string, mode: 'light' | 'dark'): { id: string; distance: number } {
  const packaged = middleColors(readPng(path))
  return APP_ICON_OPTIONS.map(({ id }) => ({
    id,
    distance: difference(
      packaged,
      middleColors(readPng(`src/main/window/desktop-integration/app-icons/${id}-${mode}.png`), 50)
    )
  })).reduce((best, next) => (next.distance < best.distance ? next : best))
}

describe('packaged app icon', () => {
  it.each([
    ['resources/icon-source/knotport-icon.png', 'light'],
    ['resources/icon.png', 'light'],
    ['resources/icon-source/knotport-icon-night.png', 'dark'],
    ['resources/icon-night.png', 'dark']
  ] as const)('%s shows the default icon', (path, mode) => {
    const closest = closestIcon(path, mode)
    expect(closest.id).toBe(DEFAULT_APP_ICON_ID)
    expect(closest.distance).toBeLessThan(2)
  })

  it('packs the same picture for Windows', () => {
    const ico = readFileSync(join(root, 'resources/build/icon.ico'))
    const largest = readFileSync(join(root, 'resources/icon.png'))
    expect(ico.subarray(-largest.length).equals(largest)).toBe(true)
  })
})

// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  SNOWFALL_HOLE_PAD,
  rowLabelBoxes,
  snowfallMask,
  type SnowfallBox
} from './composer-snowfall-mask'

// The snow strip under a 736px card: 16px gutters either side, 42px down to the pane's edge.
const STRIP: SnowfallBox = { left: 300, top: 600, width: 768, height: 42 }

function svgOf(mask: string | null): Document {
  expect(mask).toMatch(/^url\("data:image\/svg\+xml,.+"\)$/)
  const encoded = mask!.slice('url("data:image/svg+xml,'.length, -'")'.length)
  return new DOMParser().parseFromString(decodeURIComponent(encoded), 'image/svg+xml')
}

function holes(mask: string | null): { x: number; y: number; width: number; height: number }[] {
  return Array.from(svgOf(mask).querySelectorAll('mask g rect')).map((rect) => ({
    x: Number(rect.getAttribute('x')),
    y: Number(rect.getAttribute('y')),
    width: Number(rect.getAttribute('width')),
    height: Number(rect.getAttribute('height'))
  }))
}

describe('snowfallMask', () => {
  it('clears nothing when the row has no labels, so the snow is left as it is', () => {
    expect(snowfallMask(STRIP, [])).toBeNull()
    expect(snowfallMask(STRIP, [{ left: 340, top: 612, width: 0, height: 8 }])).toBeNull()
    expect(
      snowfallMask({ ...STRIP, width: 0 }, [{ left: 340, top: 612, width: 60, height: 8 }])
    ).toBeNull()
  })

  it('cuts a padded hole round every label, placed in the strip’s own coordinates', () => {
    const studio = { left: 340, top: 612, width: 58, height: 8 }
    const folder = { left: 420, top: 610, width: 12, height: 12 }
    const result = holes(snowfallMask(STRIP, [studio, folder]))
    expect(result).toEqual([
      {
        x: 40 - SNOWFALL_HOLE_PAD,
        y: 12 - SNOWFALL_HOLE_PAD,
        width: 58 + SNOWFALL_HOLE_PAD * 2,
        height: 8 + SNOWFALL_HOLE_PAD * 2
      },
      {
        x: 120 - SNOWFALL_HOLE_PAD,
        y: 10 - SNOWFALL_HOLE_PAD,
        width: 12 + SNOWFALL_HOLE_PAD * 2,
        height: 12 + SNOWFALL_HOLE_PAD * 2
      }
    ])
  })

  it('keeps the snow everywhere else: an opaque strip the size of the snow layer', () => {
    const doc = svgOf(snowfallMask(STRIP, [{ left: 340, top: 612, width: 58, height: 8 }]))
    const svg = doc.documentElement
    expect(svg.getAttribute('width')).toBe('768')
    expect(svg.getAttribute('height')).toBe('42')
    const base = doc.querySelector('mask > rect')!
    expect(base.getAttribute('fill')).toBe('white')
    expect(base.getAttribute('width')).toBe('768')
    expect(base.getAttribute('height')).toBe('42')
    // Holes are drawn black through a blur, so a flake fades out at a label instead of being cut.
    const group = doc.querySelector('mask g')!
    expect(group.getAttribute('fill')).toBe('black')
    expect(group.getAttribute('filter')).toBe('url(#f)')
    expect(doc.querySelector('filter feGaussianBlur')).not.toBeNull()
  })

  it('ignores labels that lie outside the strip', () => {
    const above = { left: 340, top: 500, width: 58, height: 8 }
    const right = { left: 1200, top: 612, width: 58, height: 8 }
    expect(snowfallMask(STRIP, [above, right])).toBeNull()
  })
})

describe('rowLabelBoxes', () => {
  it('measures the elements that hold text and the icons, not their wrappers', () => {
    const row = document.createElement('div')
    row.innerHTML =
      '<span data-item="host"><svg data-item="server"><path/></svg><span data-item="name">Studio Mac</span></span>' +
      '<div data-item="filler"> </div>'
    const sizes: Record<string, DOMRect> = {
      host: new DOMRect(0, 0, 200, 22),
      server: new DOMRect(10, 5, 12, 12),
      name: new DOMRect(26, 7, 58, 8),
      filler: new DOMRect(200, 0, 400, 22)
    }
    for (const element of Array.from(row.querySelectorAll<Element>('[data-item]'))) {
      element.getBoundingClientRect = () => sizes[element.getAttribute('data-item')!]
    }
    expect(rowLabelBoxes(row)).toEqual([sizes.server, sizes.name])
  })
})

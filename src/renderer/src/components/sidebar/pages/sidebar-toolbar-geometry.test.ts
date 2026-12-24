import { describe, expect, it } from 'vitest'
import {
  capsuleEdges,
  draggedCapsule,
  landingPage,
  rubberBand,
  tabWidths,
  toolbarGeometry
} from './sidebar-toolbar-geometry'

describe('the page switcher', () => {
  it('fills its track whichever tab is unfolded', () => {
    const geometry = toolbarGeometry(200)
    for (const reveal of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0.5, 0.5]
    ]) {
      const total = tabWidths(geometry, reveal).reduce((sum, width) => sum + width, 0)
      expect(total).toBeCloseTo(tabWidths(geometry, [1, 0, 0]).reduce((sum, w) => sum + w, 0))
    }
  })

  it('rests a dragged capsule exactly where a click puts it', () => {
    const geometry = toolbarGeometry(200)
    for (const page of [0, 1, 2]) {
      const dragged = draggedCapsule(geometry, page, 1)
      const rested = capsuleEdges(geometry, page)
      expect(dragged.left).toBeCloseTo(rested.left)
      expect(dragged.right).toBeCloseTo(rested.right)
    }
  })

  it('gives a third past either end and turns past the threshold only', () => {
    expect(rubberBand(1.4)).toBe(1.4)
    expect(rubberBand(-1)).toBeCloseTo(-0.3)
    expect(rubberBand(3)).toBeCloseTo(2.3)
    expect(landingPage(0, 0.1, 0.18)).toBe(0)
    expect(landingPage(0, 0.2, 0.18)).toBe(1)
    expect(landingPage(2, 1.75, 0.18)).toBe(1)
    expect(landingPage(2, 2.3, 0.18)).toBe(2)
  })
})

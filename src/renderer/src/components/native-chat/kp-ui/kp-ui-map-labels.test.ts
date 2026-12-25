import { describe, expect, it } from 'vitest'
import { placeKpUiMapLabels, type KpUiMapLabelStop } from './kp-ui-map-labels'

const size = { width: 560, height: 300 }
const stop = (id: string, x: number, y: number, label = `Stop ${id}`): KpUiMapLabelStop => ({
  id,
  label,
  at: { x, y }
})

describe('map labels', () => {
  it('names a stop to the right of its pin when nothing is in the way', () => {
    const labels = placeKpUiMapLabels([stop('a', 100, 150)], null, size, false)
    expect(labels.get('a')?.anchor).toBe('start')
    expect(labels.get('a')?.x).toBeGreaterThan(100)
  })

  it('moves a name off the route, above or below a stop the line runs through', () => {
    const line = [stop('a', 100, 150), stop('b', 250, 150), stop('c', 400, 150)]
    expect(placeKpUiMapLabels(line, null, size, false).get('b')?.anchor).toBe('start')
    const beside = placeKpUiMapLabels(line, null, size, false).get('b')?.y ?? 0
    const routed = placeKpUiMapLabels(line, null, size, true).get('b')
    expect(Math.abs((routed?.y ?? beside) - beside)).toBeGreaterThan(10)
    expect(routed?.x).toBeLessThan(250)
  })

  it('slides a name above or below a pin along to stay inside the map', () => {
    const corner = [stop('a', 12, 40), stop('b', 12, 150), stop('c', 200, 150)]
    const label = placeKpUiMapLabels(corner, null, size, true).get('b')
    expect(label?.x).toBeGreaterThanOrEqual(2)
    expect(label?.y).toBeGreaterThan(150 + 9)
  })

  it('keeps names out from under the zoom buttons in the top right corner', () => {
    const labels = placeKpUiMapLabels([stop('a', 500, 40, 'Harbor')], null, size, false)
    expect(labels.get('a')?.anchor).toBe('end')
  })

  it('names the picked stop first, and leaves out a name that would hide another', () => {
    const crowded = [
      stop('a', 200, 150, 'A long name here'),
      stop('b', 216, 150, 'Another long name')
    ]
    const labels = placeKpUiMapLabels(crowded, 'b', size, false)
    expect(labels.get('b')?.anchor).toBe('start')
    expect(labels.get('a')?.anchor).toBe('end')
    const none = placeKpUiMapLabels([stop('a', 280, 150, '')], 'a', size, false)
    expect(none.size).toBe(0)
  })
})

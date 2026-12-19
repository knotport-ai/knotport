// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PanZoomSize } from '../../../../../shared/document-preview/pan-zoom-view'
import { usePanZoomViewport } from './use-pan-zoom-viewport'

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function Viewer({
  content,
  contentKey
}: {
  content: PanZoomSize
  contentKey: string
}): React.JSX.Element {
  const panZoom = usePanZoomViewport({ content, contentKey, contain: true })
  return (
    <div
      ref={panZoom.setCanvas}
      data-testid="canvas"
      data-scale={panZoom.scale}
      data-fitted={String(panZoom.isFitted)}
    >
      <button type="button" onClick={() => panZoom.zoomBy(2)}>
        in
      </button>
    </div>
  )
}

const canvas = () => screen.getByTestId('canvas')

it('measures its canvas before the first paint, so content never shows at 0%', () => {
  render(<Viewer content={{ width: 1600, height: 1200 }} contentKey="a" />)
  // No resize observation has been delivered yet: the size was read in the layout phase.
  const scale = Number(canvas().dataset.scale)
  expect(scale).toBeGreaterThan(0.4)
  expect(scale).toBeLessThanOrEqual(0.5)
})

it('starts each new content fitted, even at the same size as the last', () => {
  const view = render(<Viewer content={{ width: 1600, height: 1200 }} contentKey="a" />)
  fireEvent.click(screen.getByRole('button', { name: 'in' }))
  expect(canvas().dataset.fitted).toBe('false')
  view.rerender(<Viewer content={{ width: 1600, height: 1200 }} contentKey="a" />)
  expect(canvas().dataset.fitted).toBe('false')
  view.rerender(<Viewer content={{ width: 1600, height: 1200 }} contentKey="b" />)
  expect(canvas().dataset.fitted).toBe('true')
})

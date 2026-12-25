// @vitest-environment happy-dom
// The diagram viewer renders at the app root from the modal store, so expanding a diagram drawn in
// a popover records that layer and the viewer stacks above it.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useAppStore } from '@/store/index'
import DiagramViewerModal from './DiagramViewerModal'
import { useMermaidDiagramExpand } from './use-mermaid-diagram-expand'

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20"/></svg>'

afterEach(() => {
  cleanup()
  act(() => useAppStore.getState().closeModal())
})

function ExpandButton(): React.JSX.Element {
  const expand = useMermaidDiagramExpand()
  return (
    <button type="button" onClick={() => expand({ svg: SVG })}>
      Expand
    </button>
  )
}

function viewerContent(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!
}

it('opens a diagram from the app without a layer, on the dialog tier', () => {
  render(<ExpandButton />)
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
  expect(useAppStore.getState().modalData).toEqual({ svg: SVG })
  cleanup()
  render(<DiagramViewerModal />)
  expect(viewerContent().style.zIndex).toBe('')
})

it('stacks a diagram expanded inside the item popover above that popover', () => {
  render(
    <Popover open>
      <PopoverAnchor asChild>
        <span>anchor</span>
      </PopoverAnchor>
      <PopoverContent aria-label="Activity">
        <Popover open>
          <PopoverAnchor asChild>
            <span>item anchor</span>
          </PopoverAnchor>
          <PopoverContent aria-label="Item">
            <ExpandButton />
          </PopoverContent>
        </Popover>
      </PopoverContent>
    </Popover>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
  expect(useAppStore.getState().activeModal).toBe('diagram-viewer')
  expect(useAppStore.getState().modalData.overlayLayer).toBe(61)
  cleanup()
  render(<DiagramViewerModal />)
  expect(viewerContent().style.zIndex).toBe('62')
})

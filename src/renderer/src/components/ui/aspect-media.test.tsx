// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AspectMedia } from './aspect-media'

afterEach(cleanup)

function find<E extends HTMLElement>(selector: string): E {
  const element = document.querySelector<E>(selector)
  if (!element) {
    throw new Error(`No ${selector}`)
  }
  return element
}
const picture = (): HTMLImageElement => find('img')
const frame = (): HTMLElement => find('[data-slot="aspect-media"]')

/** Answers the picture's request with a file of this size. */
function arrive(width: number, height: number): void {
  Object.defineProperties(picture(), {
    naturalWidth: { configurable: true, value: width },
    naturalHeight: { configurable: true, value: height }
  })
  fireEvent.load(picture())
}

describe('AspectMedia', () => {
  it('has its final size before a picture of known size arrives', () => {
    const onLoad = vi.fn()
    render(<AspectMedia src="/known.png" alt="Chart" width={320} height={80} onLoad={onLoad} />)
    expect(frame().dataset.mediaState).toBe('loading')
    const before = frame().style.cssText
    expect(frame().style.width).toBe('320px')
    expect(before).toContain('aspect-ratio: 4')
    // A file at twice the size still fills the frame it was promised.
    arrive(640, 160)
    expect(frame().dataset.mediaState).toBe('settled')
    expect(frame().style.cssText).toBe(before)
    expect(onLoad).toHaveBeenCalledOnce()
  })

  it('narrows a tall picture to its height limit', () => {
    render(<AspectMedia src="/tall.png" alt="" width={300} height={600} maxHeight={200} />)
    expect(frame().style.width).toBe('100px')
  })

  it('keeps a given ratio whatever arrives', () => {
    render(<AspectMedia src="/cover.png" alt="Cover" ratio={6} fit="cover" />)
    const before = frame().style.cssText
    arrive(100, 100)
    expect(frame().style.cssText).toBe(before)
    expect(picture().classList.contains('object-cover')).toBe(true)
  })

  it('remembers the size of a picture nothing knew, so only the first visit grows', () => {
    const first = render(<AspectMedia src="/unknown.png" alt="" pendingHeight={40} />)
    expect(frame().style.height).toBe('40px')
    arrive(320, 80)
    expect(frame().style.width).toBe('320px')
    first.unmount()
    render(<AspectMedia src="/unknown.png" alt="" pendingHeight={40} />)
    expect(frame().style.width).toBe('320px')
    expect(frame().dataset.mediaState).toBe('settled')
  })

  it('starts over for another picture in the same place', () => {
    const { rerender } = render(<AspectMedia src="/one.png" alt="" pendingHeight={40} />)
    arrive(320, 80)
    rerender(<AspectMedia src="/two.png" alt="" pendingHeight={40} />)
    expect(frame().style.height).toBe('40px')
    expect(frame().dataset.mediaState).toBe('loading')
  })

  it('keeps its place and shows the alternative text when the picture fails', () => {
    render(<AspectMedia src="/gone.png" alt="Chart" pendingHeight={40} />)
    fireEvent.error(picture())
    expect(frame().style.height).toBe('40px')
    expect(picture().classList.contains('opacity-0')).toBe(false)
    expect(screen.getByAltText('Chart')).toBeTruthy()
  })

  it('gives the room of a remembered size back when the picture fails', () => {
    const first = render(<AspectMedia src="/moved.png" alt="Chart" pendingHeight={40} />)
    arrive(900, 1200)
    first.unmount()
    render(<AspectMedia src="/moved.png" alt="Chart" pendingHeight={40} />)
    expect(frame().style.width).toBe('900px')
    fireEvent.error(picture())
    expect(frame().style.width).toBe('100%')
    expect(frame().style.height).toBe('40px')
  })
})

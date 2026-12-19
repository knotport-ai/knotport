// @vitest-environment happy-dom
// The full-window viewer steps between a message's images without remounting, flashing or
// flickering its controls; its one dock closes it, as do Esc and a press beside the picture.
import { useRef, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearDecodedImages } from '@/components/editor/document-images/decoded-image-cache'
import { stubImageDecoding } from '@/components/editor/document-images/decoded-image-cache.test-fixture'
import { NativeChatMediaViewer } from './NativeChatMediaViewer'

const SOURCES = ['blob:one', 'blob:two', 'blob:three']

beforeEach(() => {
  stubImageDecoding()
  // A desktop window: the viewport has room, so each 10×10 picture sits centered in it.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
})

afterEach(() => {
  cleanup()
  clearDecodedImages()
  vi.restoreAllMocks()
})

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
const dialog = () => screen.queryByRole('dialog')
const content = () => document.querySelectorAll<HTMLElement>('[data-slot="dialog-content"]')
const dock = () => document.querySelector<HTMLElement>('[data-native-chat-media-dock]')
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const viewport = () => {
  const element = dialog()?.querySelector<HTMLElement>('[tabindex="0"]')
  if (!element) {
    throw new Error('expected the media viewport')
  }
  return element
}

function MessageImages({ onClosed }: { onClosed?: () => void }): React.JSX.Element {
  const [index, setIndex] = useState<number | null>(null)
  const group = useRef<HTMLDivElement>(null)
  return (
    <div ref={group}>
      {SOURCES.map((src, at) => (
        <button key={src} type="button" data-tile={at} onClick={() => setIndex(at)}>
          {src}
        </button>
      ))}
      <NativeChatMediaViewer
        open={index !== null}
        onOpenChange={(open) => {
          if (!open) {
            setIndex(null)
            onClosed?.()
          }
        }}
        src={index === null ? null : SOURCES[index]}
        title={index === null ? '' : `image-${index + 1}.png`}
        source={{ path: index === null ? '/none.png' : `/w/image-${index + 1}.png` }}
        opener={group}
        onPrevious={index !== null && index > 0 ? () => setIndex(index - 1) : null}
        onNext={index !== null && index < 2 ? () => setIndex(index + 1) : null}
        position={index === null ? undefined : { index, count: 3 }}
      />
    </div>
  )
}

async function openFirst(onClosed?: () => void): Promise<void> {
  render(<MessageImages onClosed={onClosed} />)
  act(() => {
    document.querySelector<HTMLButtonElement>('[data-tile="0"]')?.click()
  })
  await settle()
}

it('keeps one dialog and one image through every step, with no 0% and no control flicker', async () => {
  await openFirst()
  const shell = content()[0]
  const picture = dialog()?.querySelector('img')
  expect(picture?.getAttribute('src')).toBe('blob:one')
  const readout = screen.getByRole('group', { name: 'Zoom' }).querySelector('[aria-live]')
  const copy = button('Copy image')
  const annotate = button(/Annotate/)
  const seen: string[] = []
  const observer = new MutationObserver(() => {
    seen.push(
      `zoom:${readout?.textContent} copy:${copy.getAttribute('aria-disabled')} annotate:${annotate.getAttribute('aria-disabled')}`
    )
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true
  })
  const steps = [
    ['ArrowRight', 'blob:two'],
    ['ArrowRight', 'blob:three'],
    ['ArrowLeft', 'blob:two'],
    ['ArrowLeft', 'blob:one']
  ] as const
  for (const [key, expected] of steps) {
    fireEvent.keyDown(viewport(), { key })
    await settle()
    expect(dialog()?.querySelector('img')?.getAttribute('src')).toBe(expected)
    // The same dialog, the same picture element: nothing remounts or fades in again.
    expect(content()).toHaveLength(1)
    expect(content()[0]).toBe(shell)
    expect(dialog()?.querySelector('img')).toBe(picture)
  }
  observer.disconnect()
  expect(seen.length).toBeGreaterThan(0)
  // Every state painted along the way had a real zoom and every control available.
  expect(seen.filter((state) => /zoom:(?:0%|–)|copy:true|annotate:true/.test(state))).toEqual([])
})

it('moves the counter and the title with the picture, in one commit', async () => {
  await openFirst()
  fireEvent.keyDown(viewport(), { key: 'ArrowRight' })
  // Not yet decoded: the first picture, its name and its position stay together.
  expect(dialog()?.querySelector('img')?.getAttribute('src')).toBe('blob:one')
  expect(dock()?.textContent).toContain('1 / 3')
  expect(dialog()?.querySelector('[title="image-1.png"]')).not.toBeNull()
  await settle()
  expect(dialog()?.querySelector('img')?.getAttribute('src')).toBe('blob:two')
  expect(dock()?.textContent).toContain('2 / 3')
  expect(dialog()?.querySelector('[title="image-2.png"]')).not.toBeNull()
})

it('leaves focus where it is while stepping, on the dock arrow or the picture', async () => {
  await openFirst()
  const next = button('Next image')
  next.focus()
  fireEvent.click(next)
  await settle()
  expect(document.activeElement).toBe(next)
  const media = viewport()
  media.focus()
  fireEvent.keyDown(media, { key: 'ArrowRight' })
  await settle()
  expect(document.activeElement).toBe(media)
})

it('puts every control in one bottom dock, with Close last and nothing at the top right', async () => {
  await openFirst()
  const controls = [...(dialog()?.querySelectorAll('button, a[href]') ?? [])]
  expect(controls.length).toBeGreaterThan(0)
  expect(controls.every((control) => dock()?.contains(control))).toBe(true)
  expect(controls.at(-1)?.getAttribute('aria-label')).toBe('Close')
})

it('closes on a press beside the picture or on the bare surround, but not while annotating', async () => {
  const onClosed = vi.fn()
  await openFirst(onClosed)
  const press = (target: HTMLElement) => {
    fireEvent.pointerDown(target, { button: 0, pointerId: 1, clientX: 5, clientY: 5 })
    fireEvent.pointerUp(target, { button: 0, pointerId: 1, clientX: 5, clientY: 5 })
    fireEvent.click(target, { clientX: 5, clientY: 5 })
  }
  fireEvent.keyDown(viewport(), { key: 'c' })
  expect(button(/Done/).getAttribute('aria-pressed')).toBe('true')
  press(viewport())
  press(content()[0])
  await settle()
  expect(onClosed).not.toHaveBeenCalled()
  expect(dialog()).not.toBeNull()

  fireEvent.keyDown(viewport(), { key: 'Escape' })
  expect(button(/Annotate/).getAttribute('aria-pressed')).toBe('false')
  press(viewport())
  await settle()
  expect(onClosed).toHaveBeenCalledTimes(1)
  expect(dialog()).toBeNull()

  act(() => {
    document.querySelector<HTMLButtonElement>('[data-tile="1"]')?.click()
  })
  await settle()
  press(content()[0])
  await settle()
  expect(onClosed).toHaveBeenCalledTimes(2)
})

it('steps back with Esc: out of annotating first, then out of the viewer', async () => {
  const onClosed = vi.fn()
  await openFirst(onClosed)
  fireEvent.keyDown(viewport(), { key: 'c' })
  expect(button(/Done/).getAttribute('aria-pressed')).toBe('true')
  fireEvent.keyDown(viewport(), { key: 'Escape' })
  expect(dialog()).not.toBeNull()
  expect(button(/Annotate/).getAttribute('aria-pressed')).toBe('false')
  fireEvent.keyDown(viewport(), { key: 'Escape' })
  await settle()
  expect(onClosed).toHaveBeenCalledTimes(1)
  expect(dialog()).toBeNull()
})

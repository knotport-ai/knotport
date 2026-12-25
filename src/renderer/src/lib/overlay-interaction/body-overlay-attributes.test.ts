// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { installBodyOverlayAttributes } from './body-overlay-attributes'

let dispose: (() => void) | null = null
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
})

function addOverlay(attributes: Record<string, string>): HTMLElement {
  const overlay = document.createElement('div')
  overlay.dataset.slot = 'dialog-overlay'
  overlay.dataset.state = 'open'
  Object.assign(overlay.dataset, attributes)
  document.body.append(overlay)
  return overlay
}

it('recedes the window only for a centered dialog, and only until it starts closing', async () => {
  dispose = installBodyOverlayAttributes()
  addOverlay({})
  await vi.waitFor(() => expect(document.body.hasAttribute('data-modal-overlay-open')).toBe(true))
  expect(document.body.hasAttribute('data-modal-recede')).toBe(false)

  const dialog = addOverlay({ recede: '' })
  await vi.waitFor(() => expect(document.body.hasAttribute('data-modal-recede')).toBe(true))
  dialog.dataset.state = 'closed'
  await vi.waitFor(() => expect(document.body.hasAttribute('data-modal-recede')).toBe(false))
})

it('mirrors the topmost open modal layer, so raised toasts can stack over it', async () => {
  dispose = installBodyOverlayAttributes()
  const resting = addOverlay({})
  await vi.waitFor(() => expect(document.body.getAttribute('data-modal-overlay-layer')).toBe('50'))
  const viewer = addOverlay({ overlayLayer: '62' })
  await vi.waitFor(() => expect(document.body.getAttribute('data-modal-overlay-layer')).toBe('62'))
  viewer.dataset.state = 'closed'
  await vi.waitFor(() => expect(document.body.getAttribute('data-modal-overlay-layer')).toBe('50'))
  resting.dataset.state = 'closed'
  await vi.waitFor(() => expect(document.body.hasAttribute('data-modal-overlay-layer')).toBe(false))
})

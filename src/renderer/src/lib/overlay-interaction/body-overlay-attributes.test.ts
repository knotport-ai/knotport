// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import {
  BENEATH_MODAL_ATTRIBUTE,
  installBodyOverlayAttributes,
  VISIBLE_ACTIVITY_PORTAL_CONTAINER
} from './body-overlay-attributes'

let dispose: (() => void) | null = null
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
})

function addOverlay(
  attributes: Record<string, string>,
  parent: HTMLElement = document.body
): HTMLElement {
  const overlay = document.createElement('div')
  overlay.dataset.slot = 'dialog-overlay'
  overlay.dataset.state = 'open'
  Object.assign(overlay.dataset, attributes)
  parent.append(overlay)
  return overlay
}

/** A Radix tooltip, menu or popover, as it portals. */
function addFloatingLayer(parent: HTMLElement = document.body): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.setAttribute('data-radix-popper-content-wrapper', '')
  wrapper.style.zIndex = '90'
  parent.append(wrapper)
  return wrapper
}

/** A chat surface's portal container (activity-portal-container.tsx). */
function addActivityPortalContainer(visible: boolean): HTMLElement {
  const container = document.createElement('div')
  container.dataset.activityPortalContainer = visible ? VISIBLE_ACTIVITY_PORTAL_CONTAINER : 'hidden'
  document.body.append(container)
  return container
}

/** Lets the observer handle what just changed, for asserting that something stays as it is. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10))
const bodyFlag = (name: string): boolean => document.body.hasAttribute(name)
const beneath = (layer: HTMLElement): boolean => layer.hasAttribute(BENEATH_MODAL_ATTRIBUTE)

it('dims and blurs behind a modal until it starts closing, and never asks the app to shrink', async () => {
  dispose = installBodyOverlayAttributes()
  const dialog = addOverlay({})
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(true))
  expect(bodyFlag('data-modal-overlay-blur')).toBe(true)
  // The app once scaled to 0.985 on this attribute and showed the bare window base at every edge.
  expect(bodyFlag('data-modal-recede')).toBe(false)

  dialog.dataset.state = 'closed'
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(false))
  expect(bodyFlag('data-modal-overlay-blur')).toBe(false)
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
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-layer')).toBe(false))
})

it('counts a modal opened from a chat surface, only while its pane shows', async () => {
  dispose = installBodyOverlayAttributes()
  const container = addActivityPortalContainer(true)
  const dialog = addOverlay({}, container)
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(true))
  expect(bodyFlag('data-modal-overlay-blur')).toBe(true)
  expect(document.body.getAttribute('data-modal-overlay-layer')).toBe('50')

  // Another pane took the window: the container is display: none and its dialog shows nothing.
  container.dataset.activityPortalContainer = 'hidden'
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(false))
  container.dataset.activityPortalContainer = VISIBLE_ACTIVITY_PORTAL_CONTAINER
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(true))

  dialog.dataset.state = 'closed'
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(false))
})

it('leaves a hidden chat surface out entirely', async () => {
  dispose = installBodyOverlayAttributes()
  addOverlay({}, addActivityPortalContainer(false))
  addOverlay({ state: 'closed' })
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(false))
  expect(bodyFlag('data-modal-overlay-blur')).toBe(false)
})

it('puts floating layers already open under a modal that opens over them', async () => {
  dispose = installBodyOverlayAttributes()
  const chat = addActivityPortalContainer(true)
  // A composer tooltip in its chat's container and a rail tooltip at body level.
  const composerTooltip = addFloatingLayer(chat)
  const railTooltip = addFloatingLayer()
  await settle()
  const profileCard = addOverlay({})
  await vi.waitFor(() => expect(beneath(composerTooltip)).toBe(true))
  expect(beneath(railTooltip)).toBe(true)

  // One opened from inside the dialog comes later and stays above its scrim.
  const inviteMenu = addFloatingLayer()
  await settle()
  expect(beneath(inviteMenu)).toBe(false)

  profileCard.dataset.state = 'closed'
  await vi.waitFor(() => expect(beneath(composerTooltip)).toBe(false))
  expect(beneath(railTooltip)).toBe(false)
})

it('keeps a layer that opens with its own dialog above that dialog', async () => {
  dispose = installBodyOverlayAttributes()
  // One commit mounts the dialog and a picker inside it that starts open.
  addOverlay({})
  const picker = addFloatingLayer()
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(true))
  await settle()
  expect(beneath(picker)).toBe(false)
})

it('restores a layer opened from one dialog when a second dialog over it closes', async () => {
  dispose = installBodyOverlayAttributes()
  addOverlay({})
  await settle()
  const popover = addFloatingLayer()
  await settle()
  expect(beneath(popover)).toBe(false)

  // An image preview opened from that popover stacks above it (overlay-layer-context.ts).
  const preview = addOverlay({ overlayLayer: '61', preserveBackgroundDetail: '' })
  await vi.waitFor(() => expect(beneath(popover)).toBe(true))
  preview.dataset.state = 'closed'
  await vi.waitFor(() => expect(beneath(popover)).toBe(false))
})

it('sends a reused overlay back over layers opened while it was closed', async () => {
  dispose = installBodyOverlayAttributes()
  const prompt = addOverlay({})
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(true))
  prompt.dataset.state = 'closed'
  await vi.waitFor(() => expect(bodyFlag('data-modal-overlay-open')).toBe(false))

  const menu = addFloatingLayer()
  await settle()
  expect(beneath(menu)).toBe(false)
  prompt.dataset.state = 'open'
  await vi.waitFor(() => expect(beneath(menu)).toBe(true))
})

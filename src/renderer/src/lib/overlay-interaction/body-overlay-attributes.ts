const MODAL_OVERLAY = ":is([data-slot='dialog-overlay'], [data-slot='sheet-overlay'])"
// Radix positions every tooltip, menu, popover, select and hover card in one of these.
const FLOATING_LAYER = '[data-radix-popper-content-wrapper]'
/** The value activity-portal-container.tsx gives a chat surface's portal container while its pane
 *  shows. The container is `display: contents`, so what it holds stacks at body level. */
export const VISIBLE_ACTIVITY_PORTAL_CONTAINER = 'visible'
const ACTIVITY_PORTAL_CONTAINER_CHILD_SELECTOR = ':scope > [data-activity-portal-container]'

/** Body-level overlays: body children, and the children of a chat surface's visible portal
 *  container. A hidden pane's container is `display: none`, so its overlays count for nothing. */
function bodyLevel(selector: string): string {
  return `:scope > ${selector}, ${ACTIVITY_PORTAL_CONTAINER_CHILD_SELECTOR}[data-activity-portal-container='${VISIBLE_ACTIVITY_PORTAL_CONTAINER}'] > ${selector}`
}

const MOUNTED_MODAL_OVERLAY_SELECTOR = bodyLevel(MODAL_OVERLAY)
// Radix keeps a closing overlay mounted through its fade; it must not hold the blur past the dim.
const OPEN_MODAL_OVERLAY = `${MODAL_OVERLAY}:not([data-state='closed'])`
export const MODAL_OVERLAY_CHILD_SELECTOR = bodyLevel(OPEN_MODAL_OVERLAY)
const BLURRING_MODAL_OVERLAY_SELECTOR = bodyLevel(
  `${OPEN_MODAL_OVERLAY}:not([data-preserve-background-detail])`
)
const FLOATING_LAYER_SELECTOR = bodyLevel(FLOATING_LAYER)
const ONBOARDING_OVERLAY_CHILD_SELECTOR = ':scope > [data-onboarding-overlay]'
/** The topmost open modal overlay's z-index (its `data-overlay-layer`), which raised toasts stack
 *  over (toaster-modal-layer.ts). Absent while no modal is open. */
export const MODAL_OVERLAY_LAYER_ATTRIBUTE = 'data-modal-overlay-layer'
/** On a tooltip, menu or popover that was already open when a modal opened over it: main.css drops
 *  it under that modal's scrim, where the rest of the app is. */
export const BENEATH_MODAL_ATTRIBUTE = 'data-beneath-modal'
// A dialog's resting tier, for an overlay drawn without the Dialog or Sheet primitive.
const DEFAULT_MODAL_OVERLAY_LAYER = 50

function topModalOverlayLayer(openOverlays: readonly HTMLElement[]): string | null {
  let top = 0
  for (const overlay of openOverlays) {
    top = Math.max(top, Number(overlay.dataset.overlayLayer) || DEFAULT_MODAL_OVERLAY_LAYER)
  }
  return top > 0 ? String(top) : null
}

let disposeInstalledObserver: (() => void) | null = null

/** Mirror body-level overlays onto body attributes for CSS. A body:has() rule with a descendant
 *  subject made Chromium restyle the whole document on every DOM mutation anywhere in the app. */
export function installBodyOverlayAttributes(): () => void {
  if (disposeInstalledObserver) {
    return disposeInstalledObserver
  }
  const body = document.body
  const observer = new MutationObserver(() => sync())
  // Open order, not z-index or DOM order: the floating layers already open when each modal opened.
  // A layer opened from inside the modal, even in the same commit as the modal, stays above its scrim.
  const beneathByModal = new Map<Element, ReadonlySet<Element>>()
  let shownLayers: ReadonlySet<Element> = new Set()
  const sync = (): void => {
    for (const container of body.querySelectorAll(ACTIVITY_PORTAL_CONTAINER_CHILD_SELECTOR)) {
      // Chat surfaces portal here (activity-portal-container.tsx); its pane shows and hides it.
      observer.observe(container, {
        childList: true,
        attributes: true,
        attributeFilter: ['data-activity-portal-container']
      })
    }
    for (const overlay of body.querySelectorAll(MOUNTED_MODAL_OVERLAY_SELECTOR)) {
      // A queued confirmation reuses its overlay at the next prompt's layer.
      observer.observe(overlay, {
        attributes: true,
        attributeFilter: ['data-state', 'data-overlay-layer']
      })
    }
    const openOverlays = [...body.querySelectorAll<HTMLElement>(MODAL_OVERLAY_CHILD_SELECTOR)]
    const floatingLayers = [...body.querySelectorAll(FLOATING_LAYER_SELECTOR)]
    const stillOpen = new Set<Element>(openOverlays)
    for (const overlay of beneathByModal.keys()) {
      if (!stillOpen.has(overlay)) {
        beneathByModal.delete(overlay)
      }
    }
    for (const overlay of openOverlays) {
      if (!beneathByModal.has(overlay)) {
        beneathByModal.set(overlay, shownLayers)
      }
    }
    shownLayers = new Set(floatingLayers)
    for (const layer of floatingLayers) {
      const beneath = [...beneathByModal.values()].some((layers) => layers.has(layer))
      layer.toggleAttribute(BENEATH_MODAL_ATTRIBUTE, beneath)
    }
    // toggleAttribute is a no-op when the state is unchanged, so unrelated portals cost no restyle.
    body.toggleAttribute('data-modal-overlay-open', openOverlays.length > 0)
    body.toggleAttribute(
      'data-modal-overlay-blur',
      body.querySelector(BLURRING_MODAL_OVERLAY_SELECTOR) !== null
    )
    body.toggleAttribute(
      'data-onboarding-overlay-open',
      body.querySelector(ONBOARDING_OVERLAY_CHILD_SELECTOR) !== null
    )
    const layer = topModalOverlayLayer(openOverlays)
    if (layer === null) {
      body.removeAttribute(MODAL_OVERLAY_LAYER_ATTRIBUTE)
    } else if (body.getAttribute(MODAL_OVERLAY_LAYER_ATTRIBUTE) !== layer) {
      body.setAttribute(MODAL_OVERLAY_LAYER_ATTRIBUTE, layer)
    }
  }
  sync()
  // Overlays portal as direct body children or into a chat surface's container; watching only
  // those children and overlay state keeps the callback off app mutations.
  observer.observe(body, { childList: true })
  disposeInstalledObserver = () => {
    observer.disconnect()
    disposeInstalledObserver = null
  }
  return disposeInstalledObserver
}

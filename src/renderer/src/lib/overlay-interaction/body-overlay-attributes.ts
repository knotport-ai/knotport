const MOUNTED_MODAL_OVERLAY_CHILD_SELECTOR =
  ":scope > :is([data-slot='dialog-overlay'], [data-slot='sheet-overlay'])"
// Radix keeps a closing overlay mounted through its fade; it must not hold the blur past the dim.
export const MODAL_OVERLAY_CHILD_SELECTOR = `${MOUNTED_MODAL_OVERLAY_CHILD_SELECTOR}:not([data-state='closed'])`
const ONBOARDING_OVERLAY_CHILD_SELECTOR = ':scope > [data-onboarding-overlay]'
/** The topmost open modal overlay's z-index (its `data-overlay-layer`), which raised toasts stack
 *  over (toaster-modal-layer.ts). Absent while no modal is open. */
export const MODAL_OVERLAY_LAYER_ATTRIBUTE = 'data-modal-overlay-layer'
// A dialog's resting tier, for an overlay drawn without the Dialog or Sheet primitive.
const DEFAULT_MODAL_OVERLAY_LAYER = 50

function topModalOverlayLayer(body: HTMLElement): string | null {
  let top = 0
  for (const overlay of body.querySelectorAll<HTMLElement>(MODAL_OVERLAY_CHILD_SELECTOR)) {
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
  const sync = (): void => {
    for (const overlay of body.querySelectorAll(MOUNTED_MODAL_OVERLAY_CHILD_SELECTOR)) {
      // A queued confirmation reuses its overlay at the next prompt's layer.
      observer.observe(overlay, {
        attributes: true,
        attributeFilter: ['data-state', 'data-overlay-layer']
      })
    }
    // toggleAttribute is a no-op when the state is unchanged, so unrelated portals cost no restyle.
    body.toggleAttribute(
      'data-modal-overlay-open',
      body.querySelector(MODAL_OVERLAY_CHILD_SELECTOR) !== null
    )
    body.toggleAttribute(
      'data-modal-overlay-blur',
      body.querySelector(
        `${MODAL_OVERLAY_CHILD_SELECTOR}:not([data-preserve-background-detail])`
      ) !== null
    )
    body.toggleAttribute(
      'data-modal-recede',
      body.querySelector(`${MODAL_OVERLAY_CHILD_SELECTOR}[data-recede]`) !== null
    )
    body.toggleAttribute(
      'data-onboarding-overlay-open',
      body.querySelector(ONBOARDING_OVERLAY_CHILD_SELECTOR) !== null
    )
    const layer = topModalOverlayLayer(body)
    if (layer === null) {
      body.removeAttribute(MODAL_OVERLAY_LAYER_ATTRIBUTE)
    } else if (body.getAttribute(MODAL_OVERLAY_LAYER_ATTRIBUTE) !== layer) {
      body.setAttribute(MODAL_OVERLAY_LAYER_ATTRIBUTE, layer)
    }
  }
  sync()
  // Overlays portal as direct body children; watching only body children and overlay state keeps
  // the callback off app mutations.
  observer.observe(body, { childList: true })
  disposeInstalledObserver = () => {
    observer.disconnect()
    disposeInstalledObserver = null
  }
  return disposeInstalledObserver
}

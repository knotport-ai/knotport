import { flushSync } from 'react-dom'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'

type ViewTransitionContainer = HTMLElement & {
  startViewTransition?: Document['startViewTransition']
}

type ActiveTransitionState = {
  transition: ViewTransition
  tagged: HTMLElement[]
  control: HTMLElement | null | undefined
  pointer: AbortController
  restore?: () => void
  reversals: number
}

const activeListFolds = new WeakMap<HTMLElement, ActiveTransitionState>()

function clearTaggedNames(tagged: HTMLElement[]): void {
  for (const el of tagged) {
    el.style.viewTransitionName = ''
  }
}

function reverseListFold(viewport: HTMLElement, state: ActiveTransitionState): void {
  const revision = ++state.reversals
  void state.transition.ready.then(
    () => {
      if (activeListFolds.get(viewport) !== state || state.reversals !== revision) {
        return
      }
      const backwards = revision % 2 === 1
      const animations = viewport.getAnimations({ subtree: true }).filter((animation) => {
        const effect = animation.effect
        return (
          effect instanceof KeyframeEffect && effect.pseudoElement?.startsWith('::view-transition-')
        )
      })
      for (const animation of animations) {
        const playingBackwards = animation.playbackRate < 0
        if (playingBackwards !== backwards) {
          animation.reverse()
        }
      }
    },
    () => {}
  )
}

function settleListFold(viewport: HTMLElement, state: ActiveTransitionState): void {
  state.pointer.abort()
  clearTaggedNames(state.tagged)
  activeListFolds.delete(viewport)
  if (state.restore && state.reversals % 2 === 1) {
    if (viewport.dataset.sidebarMotion === 'sidebar-pane') {
      // Keep the legacy close delay out of the frame that commits a reversed pane.
      viewport.dataset.sidebarMotionSettling = ''
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          delete viewport.dataset.sidebarMotionSettling
        })
      })
    }
    flushSync(state.restore)
  }
}

function keepDisclosureClickable(control: HTMLButtonElement, pointer: AbortController): void {
  control.ownerDocument.addEventListener(
    'click',
    (event) => {
      // Chromium hit-tests the ancestor of a captured scope until its live content is restored.
      if (
        !event.isTrusted ||
        !event.detail ||
        !(event.target instanceof Element) ||
        !event.target.contains(control) ||
        !control.isConnected
      ) {
        return
      }
      const { left, right, top, bottom } = control.getBoundingClientRect()
      if (
        event.clientX >= left &&
        event.clientX < right &&
        event.clientY >= top &&
        event.clientY < bottom
      ) {
        event.stopPropagation()
        control.click()
      }
    },
    { capture: true, signal: pointer.signal }
  )
}

/**
 * Animates a virtualized or flat-sibling list fold inside an element-scoped View Transition.
 * Elements inside the viewport bearing `data-list-fold-key` keep matching transition names
 * across the update so surviving rows and headers glide smoothly while folded rows fade/clip.
 */
export function animateListFold(
  controlOrContainer: HTMLElement | null | undefined,
  toggle: () => void,
  viewportSelector = '[data-list-fold-viewport]',
  itemKeyAttr = 'data-list-fold-key',
  options?: {
    viewport?: HTMLElement | null
    restore: () => void
    itemSelector?: string
  }
): void {
  const viewport: ViewTransitionContainer | null =
    controlOrContainer?.closest<ViewTransitionContainer>(viewportSelector) ??
    options?.viewport ??
    null
  const restore = options?.restore
  if (
    !viewport?.startViewTransition ||
    viewport.ownerDocument.hidden ||
    readPrefersReducedMotion()
  ) {
    toggle()
    return
  }

  const prev = activeListFolds.get(viewport)
  if (prev) {
    if (prev.restore && prev.control === controlOrContainer) {
      reverseListFold(viewport, prev)
      return
    }
    settleListFold(viewport, prev)
    prev.transition.skipTransition()
  }

  const keyToName = new Map<string, string>()
  const tagged: HTMLElement[] = []
  let seq = 0
  const itemSelector = options?.itemSelector ?? `[${itemKeyAttr}]`
  const sidebarMotion = viewport.dataset.sidebarMotion

  const tagItems = (newNames: boolean): void => {
    const items = viewport.querySelectorAll<HTMLElement>(itemSelector)
    const used = new Set<string>()
    const names: [HTMLElement, string][] = []
    const clip =
      sidebarMotion === 'sidebar-rows' || sidebarMotion === 'sidebar-chat'
        ? viewport.getBoundingClientRect()
        : null
    for (const el of items) {
      const key = el.getAttribute(itemKeyAttr)
      if (!key || used.has(key)) {
        continue
      }
      used.add(key)
      let name = keyToName.get(key)
      if (!name) {
        if (!newNames) {
          continue
        }
        if (clip) {
          if (el.checkVisibility?.({ contentVisibilityAuto: true }) === false) {
            continue
          }
          const bounds = el.getBoundingClientRect()
          if (bounds.bottom <= clip.top || bounds.top >= clip.bottom || bounds.width === 0) {
            continue
          }
        }
        name = `lf-${seq++}`
        keyToName.set(key, name)
      }
      names.push([el, name])
    }
    for (const [el, name] of names) {
      if (el.style.viewTransitionName !== name) {
        el.style.viewTransitionName = name
      }
      tagged.push(el)
    }
  }

  tagItems(true)

  let transition: ViewTransition
  let state: ActiveTransitionState | undefined
  try {
    transition = viewport.startViewTransition({
      types: [sidebarMotion ?? 'list-fold'],
      update: () => {
        const isCurrent = activeListFolds.get(viewport)?.transition === transition
        if (!isCurrent && state && state.reversals % 2 === 1) {
          return
        }
        flushSync(toggle)
        if (isCurrent) {
          tagItems(Boolean(sidebarMotion))
        }
      }
    })
  } catch {
    clearTaggedNames(tagged)
    toggle()
    return
  }

  const pointer = new AbortController()
  state = {
    transition,
    tagged,
    control: controlOrContainer,
    pointer,
    restore,
    reversals: 0
  }
  activeListFolds.set(viewport, state)
  if (restore && controlOrContainer instanceof HTMLButtonElement) {
    keepDisclosureClickable(controlOrContainer, pointer)
  }

  void transition.ready.catch((error: unknown) => {
    if (error instanceof DOMException && ['AbortError', 'InvalidStateError'].includes(error.name)) {
      return
    }
    throw error
  })
  void transition.finished.finally(() => {
    if (state && activeListFolds.get(viewport) === state) {
      settleListFold(viewport, state)
    }
  })
}

export const BOOT_SPLASH_ID = 'knotport-boot-splash'
export const BOOT_SPLASH_STYLE_ID = 'knotport-boot-splash-style'
export const BOOT_SPLASH_FADE_CLASS = 'kp-dune-splash--fade-out'
export const BOOT_SPLASH_FADE_MS = 220

const BOOT_SPLASH_FALLBACK_CLEANUP_MS = BOOT_SPLASH_FADE_MS + 60
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export type DismissBootSplashOptions = {
  doc?: Document
  matchMedia?: (query: string) => Pick<MediaQueryList, 'matches'>
  requestAnimationFrame?: (callback: FrameRequestCallback) => number
  setTimeout?: typeof globalThis.setTimeout
  clearTimeout?: typeof globalThis.clearTimeout
}

function prefersReducedMotion(
  matchMedia?: (query: string) => Pick<MediaQueryList, 'matches'>
): boolean {
  try {
    const matcher = matchMedia ?? globalThis.window?.matchMedia?.bind(globalThis.window)
    return matcher ? matcher(REDUCED_MOTION_QUERY).matches : false
  } catch {
    return false
  }
}

/** Smoothly fades out and removes the cold-start Sand Dune splash once React commits. */
export function dismissBootSplash(options: DismissBootSplashOptions = {}): void {
  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!doc) {
    return
  }
  const splash = doc.getElementById(BOOT_SPLASH_ID)
  if (!splash || splash.dataset.dismissing === 'true') {
    return
  }
  splash.dataset.dismissing = 'true'

  let cleanedUp = false
  let fallbackTimer: ReturnType<typeof globalThis.setTimeout> | undefined
  const scheduleTimeout = options.setTimeout ?? globalThis.setTimeout
  const cancelTimeout = options.clearTimeout ?? globalThis.clearTimeout

  const onTransitionEnd = (event: Event): void => {
    if (event.target !== splash) {
      return
    }
    const propertyName = 'propertyName' in event ? event.propertyName : undefined
    if (propertyName && propertyName !== 'opacity') {
      return
    }
    cleanup()
  }

  const cleanup = (): void => {
    if (cleanedUp) {
      return
    }
    cleanedUp = true
    if (fallbackTimer !== undefined) {
      cancelTimeout(fallbackTimer)
      fallbackTimer = undefined
    }
    splash.removeEventListener('transitionend', onTransitionEnd)
    splash.remove()
    doc.getElementById(BOOT_SPLASH_STYLE_ID)?.remove()
  }

  if (prefersReducedMotion(options.matchMedia)) {
    cleanup()
    return
  }

  const startFade = (): void => {
    if (cleanedUp) {
      return
    }
    splash.addEventListener('transitionend', onTransitionEnd)
    splash.classList.add(BOOT_SPLASH_FADE_CLASS)
    // Guarantee removal in background/headless tabs or when theme-transition-disabled suppresses transitions.
    fallbackTimer = scheduleTimeout(cleanup, BOOT_SPLASH_FALLBACK_CLEANUP_MS)
  }

  const scheduleFrame =
    options.requestAnimationFrame ??
    (typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : undefined)

  if (scheduleFrame) {
    scheduleFrame(() => startFade())
  } else {
    startFade()
  }
}

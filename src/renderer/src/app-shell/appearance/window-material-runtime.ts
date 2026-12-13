import type {
  WindowMaterial,
  WindowMaterialHost
} from '../../../../shared/app-lifecycle/windows/window-material'
import { getRendererAppPlatform } from '../platform/renderer-app-platform'

let material: WindowMaterial | undefined
let sidebarVibrancy: boolean | undefined

/** Material this window was created with; fixed for its lifetime, so the settings value may differ until restart. */
export function activeWindowMaterial(): WindowMaterial {
  if (material === undefined) {
    try {
      material = window.api.platform.get().windowMaterial ?? 'off'
    } catch {
      material = 'off'
    }
  }
  return material
}

/** Whether this macOS window was created with native Safari-style sidebar vibrancy. */
export function activeSidebarVibrancy(): boolean {
  if (sidebarVibrancy === undefined) {
    try {
      sidebarVibrancy = window.api.platform.get().sidebarVibrancy === true
    } catch {
      sidebarVibrancy = false
    }
  }
  return sidebarVibrancy
}

export function rendererWindowMaterialHost(): WindowMaterialHost {
  let osRelease = ''
  try {
    osRelease = window.api.platform.get().osRelease
  } catch {
    // The web client and tests have no preload platform info.
  }
  return { platform: getRendererAppPlatform(), osRelease }
}

// Why unset per document: a reload must re-send its state, since main keeps the last one.
let blurSuppressed: boolean | undefined

/** A theme image paints an opaque base over the window, so the blur behind it is pure compositor cost. */
export function syncWindowMaterialWithThemeBackground(themeBackgroundActive: boolean): void {
  if (
    getRendererAppPlatform() !== 'darwin' ||
    (activeWindowMaterial() !== 'blur' && !activeSidebarVibrancy()) ||
    blurSuppressed === themeBackgroundActive
  ) {
    return
  }
  const setSuppressed = window.api.app.setWindowMaterialSuppressed
  if (typeof setSuppressed !== 'function') {
    return
  }
  blurSuppressed = themeBackgroundActive
  void setSuppressed(themeBackgroundActive).catch(() => {
    // Forget the state so the next apply retries instead of trusting a failed switch.
    if (blurSuppressed === themeBackgroundActive) {
      blurSuppressed = undefined
    }
  })
}

let sidebarVibrancyUnsubscribe: (() => void) | undefined

/** Lets main.css clear the opaque body paint before first frame so the material shows through. */
export function applyWindowMaterialToDocument(): () => void {
  const active = activeWindowMaterial()
  if (active !== 'off') {
    document.documentElement.dataset.windowMaterial = active
  }
  if (activeSidebarVibrancy()) {
    document.documentElement.dataset.sidebarVibrancy = 'true'
    if (!sidebarVibrancyUnsubscribe) {
      const subscribe = window.api?.app?.onSidebarVibrancyChanged
      if (typeof subscribe === 'function') {
        sidebarVibrancyUnsubscribe = subscribe((vibrancyActive) => {
          syncSidebarVibrancyState(vibrancyActive)
        })
      }
    }
  }
  return () => {
    sidebarVibrancyUnsubscribe?.()
    sidebarVibrancyUnsubscribe = undefined
  }
}

/** Applies the live native sidebar vibrancy state pushed from the main process. */
export function syncSidebarVibrancyState(active: boolean): void {
  if (!activeSidebarVibrancy()) {
    return
  }
  document.documentElement.dataset.sidebarVibrancy = active ? 'true' : 'false'
}

/** Fallback when live vibrancy IPC is unavailable; switches macOS sidebar vibrancy to opaque only in native fullscreen. */
export function syncSidebarVibrancyWithFullscreen(isFullScreen: boolean): void {
  if (sidebarVibrancyUnsubscribe) {
    return
  }
  syncSidebarVibrancyState(!isFullScreen)
}

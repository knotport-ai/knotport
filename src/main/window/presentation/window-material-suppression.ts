import type { BrowserWindow } from 'electron'
import {
  SIDEBAR_VIBRANCY_CHANGED_CHANNEL,
  type WindowMaterial
} from '../../../shared/app-lifecycle/windows/window-material'
import {
  CLEAR_WINDOW_BACKGROUND,
  LIGHT_WINDOW_BACKGROUND,
  MAC_BLUR_VIBRANCY,
  MAC_SIDEBAR_VIBRANCY
} from './window-material-options'

type TargetVibrancy = typeof MAC_BLUR_VIBRANCY | typeof MAC_SIDEBAR_VIBRANCY | null

type ThemeUpdateEmitter = {
  on: (event: 'updated', listener: () => void) => unknown
  removeListener: (event: 'updated', listener: () => void) => unknown
}

type RememberedWindowBackdrop = {
  material: WindowMaterial
  sidebarVibrancy: boolean
  resolveOpaqueBackground: () => string
  themeBackgroundSuppressed: boolean
  fullScreenSuppressed: boolean
  appliedVibrancy: TargetVibrancy | undefined
  appliedBackgroundColor: string | undefined
  lastNotifiedSidebarVibrancy: boolean | undefined
}

const createdMaterials = new WeakMap<BrowserWindow, RememberedWindowBackdrop>()

function resolveInitialVibrancy(
  material: WindowMaterial,
  sidebarVibrancy: boolean
): typeof MAC_BLUR_VIBRANCY | typeof MAC_SIDEBAR_VIBRANCY | undefined {
  if (material === 'blur') {
    return MAC_BLUR_VIBRANCY
  }
  if (material === 'off' && sidebarVibrancy) {
    return MAC_SIDEBAR_VIBRANCY
  }
  return undefined
}

function resolveTargetVibrancy(remembered: RememberedWindowBackdrop): TargetVibrancy | undefined {
  const baseVibrancy = resolveInitialVibrancy(remembered.material, remembered.sidebarVibrancy)
  if (!baseVibrancy) {
    return undefined
  }
  const suppressed = remembered.themeBackgroundSuppressed || remembered.fullScreenSuppressed
  return suppressed ? null : baseVibrancy
}

function notifySidebarVibrancyState(
  window: BrowserWindow,
  remembered: RememberedWindowBackdrop,
  active: boolean,
  forceNotify: boolean
): void {
  if (!remembered.sidebarVibrancy) {
    return
  }
  if (!forceNotify && remembered.lastNotifiedSidebarVibrancy === active) {
    return
  }
  if (window.webContents && !window.webContents.isDestroyed?.()) {
    window.webContents.send(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, active)
  }
  remembered.lastNotifiedSidebarVibrancy = active
}

function applyRememberedWindowVibrancy(
  window: BrowserWindow,
  remembered: RememberedWindowBackdrop,
  platform: NodeJS.Platform,
  options?: { forceNotifyRenderer?: boolean }
): void {
  if (platform !== 'darwin' || window.isDestroyed()) {
    return
  }
  const target = resolveTargetVibrancy(remembered)
  if (target === undefined) {
    return
  }
  const vibrancyChanged = target !== remembered.appliedVibrancy
  if (target === null) {
    const opaqueBackground = remembered.resolveOpaqueBackground()
    if (vibrancyChanged) {
      window.setVibrancy(null)
      remembered.appliedVibrancy = null
    }
    // Why set an opaque backing when vibrancy drops: CLEAR (#00000000) otherwise composites translucent chrome over #000000.
    if (vibrancyChanged || remembered.appliedBackgroundColor !== opaqueBackground) {
      window.setBackgroundColor?.(opaqueBackground)
      remembered.appliedBackgroundColor = opaqueBackground
    }
  } else {
    if (vibrancyChanged || remembered.appliedBackgroundColor !== CLEAR_WINDOW_BACKGROUND) {
      window.setBackgroundColor?.(CLEAR_WINDOW_BACKGROUND)
      remembered.appliedBackgroundColor = CLEAR_WINDOW_BACKGROUND
    }
    if (vibrancyChanged) {
      window.setVibrancy(target)
      remembered.appliedVibrancy = target
    }
  }
  notifySidebarVibrancyState(
    window,
    remembered,
    target !== null,
    options?.forceNotifyRenderer === true
  )
}

export function rememberWindowMaterial(
  window: BrowserWindow,
  material: WindowMaterial,
  sidebarVibrancy = false,
  resolveOpaqueBackground: () => string = () => LIGHT_WINDOW_BACKGROUND
): void {
  const initialVibrancy = resolveInitialVibrancy(material, sidebarVibrancy)
  createdMaterials.set(window, {
    material,
    sidebarVibrancy,
    resolveOpaqueBackground,
    themeBackgroundSuppressed: false,
    fullScreenSuppressed: typeof window.isFullScreen === 'function' ? window.isFullScreen() : false,
    appliedVibrancy: initialVibrancy,
    appliedBackgroundColor: initialVibrancy ? CLEAR_WINDOW_BACKGROUND : undefined,
    lastNotifiedSidebarVibrancy: undefined
  })
}

/** Drops macOS vibrancy while an opaque theme image covers it (#8482); `transparent` and Windows acrylic stay. */
export function setWindowMaterialSuppressed(
  window: BrowserWindow,
  suppressed: boolean,
  platform: NodeJS.Platform = process.platform
): void {
  const remembered = createdMaterials.get(window)
  if (!remembered) {
    return
  }
  remembered.themeBackgroundSuppressed = suppressed
  applyRememberedWindowVibrancy(window, remembered, platform)
}

/** Drops macOS vibrancy only in native fullscreen spaces (no desktop wallpaper behind); windowed resize/zoom stays vibrant. */
export function setWindowFullScreenMaterialSuppressed(
  window: BrowserWindow,
  isFullScreen: boolean,
  platform: NodeJS.Platform = process.platform
): void {
  const remembered = createdMaterials.get(window)
  if (!remembered) {
    return
  }
  remembered.fullScreenSuppressed = isFullScreen
  applyRememberedWindowVibrancy(window, remembered, platform)
}

/** Reconciles fullscreen suppression and pushes the live vibrancy state to a freshly loaded renderer without redundant native churn. */
export function syncWindowMaterialState(
  window: BrowserWindow,
  platform: NodeJS.Platform = process.platform
): void {
  const remembered = createdMaterials.get(window)
  if (!remembered) {
    return
  }
  remembered.fullScreenSuppressed =
    typeof window.isFullScreen === 'function' ? window.isFullScreen() : false
  applyRememberedWindowVibrancy(window, remembered, platform, { forceNotifyRenderer: true })
}

/** Keeps the opaque fallback backing aligned with Light/Dark switches while vibrancy is suppressed. */
export function syncWindowMaterialThemeBackground(
  window: BrowserWindow,
  platform: NodeJS.Platform = process.platform
): void {
  const remembered = createdMaterials.get(window)
  if (!remembered) {
    return
  }
  applyRememberedWindowVibrancy(window, remembered, platform)
}

/**
 * Keeps macOS sidebar/blur vibrancy continuously active during windowed resize, drag, and zoom,
 * switching cleanly to opaque only while the window occupies a native macOS fullscreen space.
 */
export function bindWindowMaterialFullscreenLifecycle(
  window: BrowserWindow,
  platform: NodeJS.Platform = process.platform,
  themeEvents?: ThemeUpdateEmitter
): () => void {
  if (platform !== 'darwin') {
    return () => {}
  }
  const onEnterFullScreen = (): void => {
    setWindowFullScreenMaterialSuppressed(window, true, platform)
  }
  const onLeaveFullScreen = (): void => {
    setWindowFullScreenMaterialSuppressed(window, false, platform)
  }
  const onThemeUpdated = (): void => {
    syncWindowMaterialThemeBackground(window, platform)
  }
  window.on('enter-full-screen', onEnterFullScreen)
  window.on('leave-full-screen', onLeaveFullScreen)
  themeEvents?.on('updated', onThemeUpdated)
  return () => {
    if (!window.isDestroyed()) {
      window.removeListener('enter-full-screen', onEnterFullScreen)
      window.removeListener('leave-full-screen', onLeaveFullScreen)
    }
    themeEvents?.removeListener('updated', onThemeUpdated)
  }
}

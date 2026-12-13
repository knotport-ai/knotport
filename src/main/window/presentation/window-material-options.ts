import type { BrowserWindowConstructorOptions } from 'electron'
import type { WindowMaterial } from '../../../shared/app-lifecycle/windows/window-material'

type WindowMaterialOptions = Pick<
  BrowserWindowConstructorOptions,
  'backgroundColor' | 'transparent' | 'vibrancy' | 'visualEffectState' | 'backgroundMaterial'
>

export const CLEAR_WINDOW_BACKGROUND = '#00000000'
export const DARK_WINDOW_BACKGROUND = '#0a0a0a'
export const LIGHT_WINDOW_BACKGROUND = '#ffffff'

export const MAC_BLUR_VIBRANCY = 'under-window'
export const MAC_SIDEBAR_VIBRANCY = 'sidebar'

export function resolveOpaqueWindowBackground(shouldUseDarkColors: boolean): string {
  return shouldUseDarkColors ? DARK_WINDOW_BACKGROUND : LIGHT_WINDOW_BACKGROUND
}

export function resolveNativeThemeSource(theme: unknown): 'system' | 'light' | 'dark' {
  return theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system'
}

/** Creation-time window options; any opaque fill would paint over the material (#8797). */
export function windowMaterialOptions(
  material: WindowMaterial,
  platform: NodeJS.Platform,
  opaqueBackground: string,
  sidebarVibrancy = false
): WindowMaterialOptions {
  if (material === 'off') {
    if (platform === 'darwin' && sidebarVibrancy) {
      // Why no `transparent` with vibrancy: it suppresses the effect view and forces full-window alpha compositing (#8482).
      // Why active: keeps Safari-style frosted sidebar material consistent even when unfocused.
      return {
        backgroundColor: CLEAR_WINDOW_BACKGROUND,
        vibrancy: MAC_SIDEBAR_VIBRANCY,
        visualEffectState: 'active'
      }
    }
    return { backgroundColor: opaqueBackground }
  }
  if (platform === 'darwin') {
    // Why no `transparent` with vibrancy: it suppresses the effect view and forces full-window alpha compositing (#8482).
    // Why active: the default follows focus and turns into a flat gray fill whenever Knotport is unfocused.
    return material === 'blur'
      ? {
          backgroundColor: CLEAR_WINDOW_BACKGROUND,
          vibrancy: MAC_BLUR_VIBRANCY,
          visualEffectState: 'active'
        }
      : { backgroundColor: CLEAR_WINDOW_BACKGROUND, transparent: true }
  }
  if (platform === 'win32') {
    return { backgroundColor: CLEAR_WINDOW_BACKGROUND, backgroundMaterial: 'acrylic' }
  }
  // Linux compositors (KWin, Mutter, Hyprland, picom) blend alpha windows and apply their own blur rules.
  return { backgroundColor: CLEAR_WINDOW_BACKGROUND, transparent: true }
}

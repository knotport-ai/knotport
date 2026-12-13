import { describe, expect, it } from 'vitest'
import {
  formatSidebarVibrancyArgument,
  parseSidebarVibrancyArgument,
  resolveSidebarVibrancy
} from '../../../shared/app-lifecycle/windows/window-material'
import {
  CLEAR_WINDOW_BACKGROUND,
  DARK_WINDOW_BACKGROUND,
  LIGHT_WINDOW_BACKGROUND,
  MAC_BLUR_VIBRANCY,
  MAC_SIDEBAR_VIBRANCY,
  resolveNativeThemeSource,
  resolveOpaqueWindowBackground,
  windowMaterialOptions
} from './window-material-options'

describe('macOS Safari-style sidebar vibrancy window options', () => {
  it('enables native sidebar vibrancy on darwin unless visual effects or transparency are reduced', () => {
    expect(resolveSidebarVibrancy(undefined, 'darwin', false)).toBe(true)
    expect(resolveSidebarVibrancy({ reduceVisualEffects: false }, 'darwin', false)).toBe(true)
    expect(resolveSidebarVibrancy({ reduceVisualEffects: true }, 'darwin', false)).toBe(false)
    expect(resolveSidebarVibrancy({ reduceVisualEffects: false }, 'darwin', true)).toBe(false)
    expect(resolveSidebarVibrancy(undefined, 'win32', false)).toBe(false)
    expect(resolveSidebarVibrancy(undefined, 'linux', false)).toBe(false)
  })

  it('round-trips the sidebar vibrancy preload argument', () => {
    const arg = formatSidebarVibrancyArgument()
    expect(parseSidebarVibrancyArgument(['--other', arg])).toBe(true)
    expect(parseSidebarVibrancyArgument(['--other'])).toBe(false)
  })

  it('configures BrowserWindow with sidebar vibrancy on darwin when material is off and sidebarVibrancy is enabled', () => {
    expect(windowMaterialOptions('off', 'darwin', '#0a0a0a', true)).toEqual({
      backgroundColor: '#00000000',
      vibrancy: MAC_SIDEBAR_VIBRANCY,
      visualEffectState: 'active'
    })
    expect(windowMaterialOptions('off', 'darwin', '#0a0a0a', false)).toEqual({
      backgroundColor: '#0a0a0a'
    })
    expect(windowMaterialOptions('off', 'win32', '#0a0a0a', true)).toEqual({
      backgroundColor: '#0a0a0a'
    })
    expect(windowMaterialOptions('off', 'linux', '#0a0a0a', true)).toEqual({
      backgroundColor: '#0a0a0a'
    })
    expect(windowMaterialOptions('blur', 'darwin', '#0a0a0a', true)).toEqual({
      backgroundColor: CLEAR_WINDOW_BACKGROUND,
      vibrancy: MAC_BLUR_VIBRANCY,
      visualEffectState: 'active'
    })
  })

  it('resolves opaque fallback backgrounds and nativeTheme sources cleanly', () => {
    expect(resolveOpaqueWindowBackground(false)).toBe(LIGHT_WINDOW_BACKGROUND)
    expect(resolveOpaqueWindowBackground(true)).toBe(DARK_WINDOW_BACKGROUND)
    expect(resolveNativeThemeSource('light')).toBe('light')
    expect(resolveNativeThemeSource('dark')).toBe('dark')
    expect(resolveNativeThemeSource('system')).toBe('system')
    expect(resolveNativeThemeSource(undefined)).toBe('system')
    expect(resolveNativeThemeSource('unexpected')).toBe('system')
  })
})

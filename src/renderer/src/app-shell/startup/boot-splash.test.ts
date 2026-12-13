// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BOOT_SPLASH_FADE_CLASS,
  BOOT_SPLASH_FADE_MS,
  BOOT_SPLASH_ID,
  BOOT_SPLASH_STYLE_ID,
  dismissBootSplash
} from './boot-splash'
import {
  THEME_PREFERENCE_CACHE_KEY,
  readCachedThemePreference,
  writeCachedThemePreference
} from '../appearance/theme-preference-cache'

function mountBootSplashDom(): { splash: HTMLDivElement; style: HTMLStyleElement } {
  const style = document.createElement('style')
  style.id = BOOT_SPLASH_STYLE_ID
  document.head.appendChild(style)

  const splash = document.createElement('div')
  splash.id = BOOT_SPLASH_ID
  document.body.appendChild(splash)

  return { splash, style }
}

describe('cold-start quiet boot splash', () => {
  afterEach(() => {
    document.getElementById(BOOT_SPLASH_ID)?.remove()
    document.getElementById(BOOT_SPLASH_STYLE_ID)?.remove()
    vi.useRealTimers()
  })

  it('ships only a delayed loading indicator in renderer index.html', () => {
    const html = readFileSync(resolve('src/renderer/index.html'), 'utf8')
    expect(html).toContain(`id="${BOOT_SPLASH_ID}"`)
    expect(html).toContain(`id="${BOOT_SPLASH_STYLE_ID}"`)
    expect(html).not.toContain('./loading/dune-light.jpg')
    expect(html).not.toContain('./loading/dune-dark.jpg')
    expect(html).not.toContain('Preparing workspace…')
    expect(html).toContain('@media (prefers-reduced-motion: reduce)')
    expect(html).toContain('startup-spin 900ms linear 400ms')
    expect(html).toContain('-webkit-app-region: drag')
    expect(html).toContain('knotport.pluginAppTheme.lastApplied')
    expect(html).toContain(THEME_PREFERENCE_CACHE_KEY)
    expect(html).not.toContain('Times New Roman')
    expect(html).not.toContain('#0071e3')
  })

  it('fades out after first animation frame and removes splash and style on opacity transitionend', () => {
    const { splash } = mountBootSplashDom()
    const frameCallbacks: FrameRequestCallback[] = []

    dismissBootSplash({
      doc: document,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (callback) => {
        frameCallbacks.push(callback)
        return frameCallbacks.length
      }
    })

    expect(splash.classList.contains(BOOT_SPLASH_FADE_CLASS)).toBe(false)
    expect(frameCallbacks).toHaveLength(1)

    // Re-invoking (e.g. React StrictMode double effect) is idempotent.
    dismissBootSplash({
      doc: document,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (callback) => {
        frameCallbacks.push(callback)
        return frameCallbacks.length
      }
    })
    expect(frameCallbacks).toHaveLength(1)

    frameCallbacks[0](16)
    expect(splash.classList.contains(BOOT_SPLASH_FADE_CLASS)).toBe(true)

    const nonOpacityEvent = new Event('transitionend')
    Object.defineProperty(nonOpacityEvent, 'propertyName', { value: 'transform' })
    splash.dispatchEvent(nonOpacityEvent)
    expect(document.getElementById(BOOT_SPLASH_ID)).not.toBeNull()

    const opacityEvent = new Event('transitionend')
    Object.defineProperty(opacityEvent, 'propertyName', { value: 'opacity' })
    splash.dispatchEvent(opacityEvent)
    expect(document.getElementById(BOOT_SPLASH_ID)).toBeNull()
    expect(document.getElementById(BOOT_SPLASH_STYLE_ID)).toBeNull()
  })

  it('cleans up via fallback timer when transitionend never fires', () => {
    vi.useFakeTimers()
    mountBootSplashDom()

    dismissBootSplash({
      doc: document,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (callback) => {
        callback(16)
        return 1
      },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout
    })

    expect(document.getElementById(BOOT_SPLASH_ID)).not.toBeNull()
    vi.advanceTimersByTime(BOOT_SPLASH_FADE_MS + 100)
    expect(document.getElementById(BOOT_SPLASH_ID)).toBeNull()
    expect(document.getElementById(BOOT_SPLASH_STYLE_ID)).toBeNull()
  })

  it('dismisses the splash even when a hidden window withholds its first frame', () => {
    vi.useFakeTimers()
    mountBootSplashDom()
    const frames: FrameRequestCallback[] = []
    dismissBootSplash({
      doc: document,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (callback) => frames.push(callback),
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout
    })
    expect(frames).toHaveLength(1)
    vi.advanceTimersByTime(BOOT_SPLASH_FADE_MS + 100)
    expect(document.getElementById(BOOT_SPLASH_ID)).toBeNull()
    expect(document.getElementById(BOOT_SPLASH_STYLE_ID)).toBeNull()
    frames[0](1000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes the boot splash immediately when prefers-reduced-motion is enabled', () => {
    mountBootSplashDom()

    dismissBootSplash({
      doc: document,
      matchMedia: () => ({ matches: true })
    })

    expect(document.getElementById(BOOT_SPLASH_ID)).toBeNull()
    expect(document.getElementById(BOOT_SPLASH_STYLE_ID)).toBeNull()
  })

  it('caches explicit light/dark theme preferences and clears system mode', () => {
    const backing = new Map<string, string>()
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key)
    } as Storage

    expect(readCachedThemePreference(storage)).toBeNull()
    writeCachedThemePreference('dark', storage)
    expect(readCachedThemePreference(storage)).toBe('dark')
    writeCachedThemePreference('light', storage)
    expect(readCachedThemePreference(storage)).toBe('light')
    writeCachedThemePreference('system', storage)
    expect(readCachedThemePreference(storage)).toBeNull()
  })
})

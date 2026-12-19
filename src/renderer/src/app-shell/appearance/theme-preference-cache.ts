import type { DocumentThemePreference } from './document-theme'

export const THEME_PREFERENCE_CACHE_KEY = 'knotport.themePreference'

/** Reads the cached explicit light/dark preference used by the boot splash before settings load. */
export function readCachedThemePreference(
  storage: Storage | null = globalThis.localStorage ?? null
): 'light' | 'dark' | null {
  try {
    const value = storage?.getItem(THEME_PREFERENCE_CACHE_KEY)
    return value === 'dark' || value === 'light' ? value : null
  } catch {
    return null
  }
}

/** Persists explicit light/dark choices for next launch; clears the cache for system mode. */
export function writeCachedThemePreference(
  theme: DocumentThemePreference,
  storage: Storage | null = globalThis.localStorage ?? null
): void {
  try {
    if (theme === 'dark' || theme === 'light') {
      storage?.setItem(THEME_PREFERENCE_CACHE_KEY, theme)
    } else {
      storage?.removeItem(THEME_PREFERENCE_CACHE_KEY)
    }
  } catch {
    // Storage can be full or unavailable; the cache only prevents a wrong-theme boot splash flash.
  }
}

export const APP_ICON_CACHE_KEY = 'knotport.appIcon'

/** The last chosen app icon, so the first paint shows its accent before settings load. */
export function readCachedAppIcon(
  storage: Storage | null = globalThis.localStorage ?? null
): string | null {
  try {
    return storage?.getItem(APP_ICON_CACHE_KEY) ?? null
  } catch {
    return null
  }
}

export function writeCachedAppIcon(
  appIcon: string,
  storage: Storage | null = globalThis.localStorage ?? null
): void {
  try {
    storage?.setItem(APP_ICON_CACHE_KEY, appIcon)
  } catch {
    // Storage can be full or unavailable; the cache only prevents a wrong-accent first paint.
  }
}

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

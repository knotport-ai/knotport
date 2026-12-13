import { invokeTauriNative, isTauriLocalDesktop } from './tauri-local-desktop'

let cachedFamilies: Promise<string[]> | null = null

/** System font families from the Tauri shell (NSFontManager); a remote browser has none to list. */
export function listLocalDesktopFonts(): Promise<string[]> {
  if (!isTauriLocalDesktop()) {
    return Promise.resolve([])
  }
  cachedFamilies ??= invokeTauriNative<string[]>('fonts_list_families').then((result) => {
    if (!result.ok || !Array.isArray(result.value)) {
      cachedFamilies = null
      return []
    }
    const families = result.value.filter((name) => typeof name === 'string' && name.trim())
    return [...new Set(families)].sort((a, b) => a.localeCompare(b))
  })
  return cachedFamilies
}

import { useAppStore } from '../store'
import { normalizeUiLanguage } from '../../../shared/i18n/ui-language'

/** Shows a fixture in the language its address may name after the fixture's own (`&language=de`). */
export function applyAddressLanguage(): void {
  const language = new URLSearchParams(window.location.search).get('language')
  if (language) {
    useAppStore.setState(({ settings }) => ({
      settings: settings && { ...settings, uiLanguage: normalizeUiLanguage(language) }
    }))
  }
}

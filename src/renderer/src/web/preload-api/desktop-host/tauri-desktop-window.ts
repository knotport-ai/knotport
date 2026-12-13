import type { PreloadApi } from '../../../../../preload/api-types'
import { detectUiLanguage } from '../../../../../shared/i18n/ui-locale'

type AppApi = PreloadApi['app']

/** WKWebView's navigator.languages is the Mac's preferred language list, the same list Electron's
 *  app.getPreferredSystemLanguages reads. */
export function createTauriSystemLanguage(): Pick<AppApi, 'getSystemLanguageDetection'> {
  return {
    getSystemLanguageDetection: async (browserPreferences) => {
      const preferences = navigator.languages?.length ? navigator.languages : browserPreferences
      return preferences?.length ? detectUiLanguage(preferences, 'native') : null
    }
  }
}

import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import type { SettingsSearchEntry } from '../search/settings-search'

export const PRIVACY_SETTING_ANCHORS = {
  overview: 'privacy-overview',
  usageData: 'privacy-usage-data',
  diagnostics: 'privacy-diagnostics'
} as const

export const getPrivacyPaneSearchEntries = createLocalizedCatalog<SettingsSearchEntry[]>(() => [])

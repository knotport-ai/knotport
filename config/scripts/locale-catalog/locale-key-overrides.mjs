import localizedInput from './locales/base-key-overrides.json' with { type: 'json' }
import { mergeLocaleKeyOverrides } from './locale-key-override-merge.mjs'

// Preserve context-sensitive translations across locales.
// Why: some fixes depend on full key context, not English value alone.
const BASE_LOCALE_KEY_OVERRIDES = localizedInput

export const LOCALE_KEY_OVERRIDES = mergeLocaleKeyOverrides(BASE_LOCALE_KEY_OVERRIDES)

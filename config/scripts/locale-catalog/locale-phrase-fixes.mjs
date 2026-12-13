import data from './locales/locale-phrase-fixes.json' with { type: 'json' }
import { readLocalePatterns } from './read-locale-patterns.mjs'

export const LOCALE_PHRASE_FIXES = readLocalePatterns(data)

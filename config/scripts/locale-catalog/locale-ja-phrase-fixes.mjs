import data from './locales/locale-ja-phrase-fixes.json' with { type: 'json' }
import { readLocalePatterns } from './read-locale-patterns.mjs'

export const JA_PHRASE_FIXES = readLocalePatterns(data)

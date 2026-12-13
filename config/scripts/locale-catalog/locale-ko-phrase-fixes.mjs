import data from './locales/locale-ko-phrase-fixes.json' with { type: 'json' }
import { readLocalePatterns } from './read-locale-patterns.mjs'

export const KO_PHRASE_FIXES_ROUND4 = readLocalePatterns(data)

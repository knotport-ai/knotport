import data from './locales/locale-zh-phrase-fixes-round5.json' with { type: 'json' }
import { readLocalePatterns } from './read-locale-patterns.mjs'

export const ZH_PHRASE_FIXES_ROUND5 = readLocalePatterns(data)

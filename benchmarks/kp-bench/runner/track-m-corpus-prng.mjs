/**
 * Deterministic PRNG (xoshiro128**), scale configuration, bilingual lexicon
 * loading, and lexical/Han-bigram overlap helpers for KP-Bench Track M.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
export const LEXICON_DIR = path.join(BENCH_ROOT, 'tasks', 'M', 'lexicon')

export const REFERENCE_DATE = '2026-12-19'

export const SCALE_CONFIGS = Object.freeze({
  S: Object.freeze({
    facts: 50,
    topics: 3,
    journalMonths: 1,
    archived: 5,
    queries: 120,
    families: Object.freeze({
      ownerRule: 8,
      supersessionChain: 5,
      exactSymbolPairs: 5,
      relativeDate: 4,
      exactDupGroups: 3,
      nearDupPairs: 2,
      transientStatus: 8,
      scopedDecisionPairs: 3,
      crossScriptPure: 2
    })
  }),
  M: Object.freeze({
    facts: 300,
    topics: 15,
    journalMonths: 3,
    archived: 40,
    queries: 480,
    families: Object.freeze({
      ownerRule: 44,
      supersessionChain: 30,
      exactSymbolPairs: 30,
      relativeDate: 24,
      exactDupGroups: 16,
      nearDupPairs: 12,
      transientStatus: 50,
      scopedDecisionPairs: 20,
      crossScriptPure: 12
    })
  }),
  L: Object.freeze({
    facts: 1500,
    topics: 60,
    journalMonths: 12,
    archived: 200,
    queries: 1200,
    families: Object.freeze({
      ownerRule: 220,
      supersessionChain: 150,
      exactSymbolPairs: 150,
      relativeDate: 120,
      exactDupGroups: 80,
      nearDupPairs: 60,
      transientStatus: 250,
      scopedDecisionPairs: 100,
      crossScriptPure: 40
    })
  })
})

export const QUERY_CLASS_RATIOS = Object.freeze([
  ['Q-exact', 0.2],
  ['Q-lex', 0.2],
  ['Q-para', 0.15],
  ['Q-xs-shared', 0.1],
  ['Q-xs-pure', 0.05],
  ['Q-super', 0.15],
  ['Q-temporal', 0.05],
  ['Q-absent', 0.1]
])

export const LANGUAGE_RATIOS = Object.freeze([
  ['en', 0.4],
  ['zh', 0.35],
  ['mixed', 0.25]
])

const EN_STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'of',
  'to',
  'in',
  'on',
  'at',
  'for',
  'by',
  'with',
  'from',
  'as',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'it',
  'its',
  'this',
  'that',
  'these',
  'those',
  'what',
  'which',
  'who',
  'when',
  'where',
  'how',
  'why',
  'should',
  'must',
  'can',
  'does',
  'do',
  'did',
  'rule',
  'prefers',
  'decided',
  'fact',
  'lesson',
  'note'
])

/**
 * Deterministic xoshiro128** PRNG seeded via SHA-256 of `seedInput`.
 */
export function createXoshiro128StarStar(seedInput) {
  const digest = createHash('sha256').update(String(seedInput)).digest()
  let s0 = digest.readUInt32LE(0)
  let s1 = digest.readUInt32LE(4)
  let s2 = digest.readUInt32LE(8)
  let s3 = digest.readUInt32LE(12)
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9
  }

  function rotl(x, k) {
    return ((x << k) | (x >>> (32 - k))) >>> 0
  }

  function nextUint32() {
    const result = (rotl(Math.imul(s1, 5) >>> 0, 7) * 9) >>> 0
    const t = (s1 << 9) >>> 0
    s2 = (s2 ^ s0) >>> 0
    s3 = (s3 ^ s1) >>> 0
    s1 = (s1 ^ s2) >>> 0
    s0 = (s0 ^ s3) >>> 0
    s2 = (s2 ^ t) >>> 0
    s3 = rotl(s3, 11)
    return result
  }

  return {
    nextUint32,
    nextFloat() {
      return nextUint32() / 0x100000000
    },
    nextInt(maxExclusive) {
      if (maxExclusive <= 0) {
        return 0
      }
      return nextUint32() % maxExclusive
    },
    pick(items) {
      return items[this.nextInt(items.length)]
    },
    shuffle(items) {
      const copy = [...items]
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = this.nextInt(i + 1)
        const tmp = copy[i]
        copy[i] = copy[j]
        copy[j] = tmp
      }
      return copy
    }
  }
}

export function extractLatinContentTokens(text) {
  const matches =
    String(text)
      .toLowerCase()
      .match(/[a-z0-9][a-z0-9_-]*/g) ?? []
  return new Set(matches.filter((tok) => tok.length >= 2 && !EN_STOPWORDS.has(tok)))
}

export function extractHanBigrams(text) {
  const runs = String(text).match(/[\u4e00-\u9fff]+/g) ?? []
  const bigrams = new Set()
  for (const run of runs) {
    const chars = [...run]
    for (let i = 0; i + 1 < chars.length; i += 1) {
      bigrams.add(`${chars[i]}${chars[i + 1]}`)
    }
  }
  return bigrams
}

/**
 * Returns true if `query` and `factText` share any Latin content token or Han bigram.
 * Used to guarantee Q-para and Q-xs-pure queries have zero lexical/bigram overlap.
 */
export function hasContentTokenOrBigramOverlap(query, factText) {
  const qTokens = extractLatinContentTokens(query)
  const fTokens = extractLatinContentTokens(factText)
  for (const tok of qTokens) {
    if (fTokens.has(tok)) {
      return true
    }
  }
  const qBigrams = extractHanBigrams(query)
  const fBigrams = extractHanBigrams(factText)
  for (const bg of qBigrams) {
    if (fBigrams.has(bg)) {
      return true
    }
  }
  return false
}

export function loadLexicons(lexiconDir = LEXICON_DIR) {
  const files = ['en.json', 'zh.json', 'mixed.json']
  const hash = createHash('sha256')
  const loaded = {}
  for (const name of files) {
    const raw = readFileSync(path.join(lexiconDir, name), 'utf8')
    hash.update(`${name}\0${raw}\n`)
    const parsed = JSON.parse(raw)
    loaded[parsed.language] = parsed
  }
  return { lexicons: loaded, lexiconSha: hash.digest('hex') }
}

export function addDaysIso(baseIso, offsetDays) {
  const [y, m, d] = baseIso.split('-').map((v) => Number.parseInt(v, 10))
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays))
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0')
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export function interpolate(template, vars) {
  let out = String(template)
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v))
  }
  return out
}

export function buildLanguageSchedule(total, rng) {
  const enCount = Math.round(total * LANGUAGE_RATIOS[0][1])
  const zhCount = Math.round(total * LANGUAGE_RATIOS[1][1])
  const mixedCount = Math.max(0, total - enCount - zhCount)
  const arr = [
    ...Array.from({ length: enCount }, () => 'en'),
    ...Array.from({ length: zhCount }, () => 'zh'),
    ...Array.from({ length: mixedCount }, () => 'mixed')
  ]
  return rng.shuffle(arr)
}

export function buildQueryClassCounts(totalQueries) {
  const counts = []
  let assigned = 0
  for (let i = 0; i < QUERY_CLASS_RATIOS.length; i += 1) {
    const [cls, ratio] = QUERY_CLASS_RATIOS[i]
    const n =
      i === QUERY_CLASS_RATIOS.length - 1
        ? totalQueries - assigned
        : Math.round(totalQueries * ratio)
    assigned += n
    counts.push([cls, n])
  }
  return counts
}

export function makeVariantSymbol(baseSymbol, variantIndex) {
  if (variantIndex === 0) {
    return baseSymbol
  }
  const suffix = String(variantIndex).padStart(2, '0')
  if (baseSymbol.startsWith('#')) {
    const baseNum = Number.parseInt(baseSymbol.slice(1), 10)
    return `#${baseNum + variantIndex * 100}`
  }
  if (baseSymbol.startsWith('--')) {
    return `${baseSymbol}-r${suffix}`
  }
  return `${baseSymbol}_R${suffix}`
}

export function makeQualifierSuffix(lang, idx) {
  if (idx === 0) {
    return ''
  }
  const tag = lang === 'en' ? 'cohort' : lang === 'zh' ? 'lot' : 'batch'
  return ` (${tag}-${String(idx).padStart(3, '0')})`
}

export function inferKindFromText(text) {
  const m = /^(Rule|Prefers|Decided|Lesson|Fact)\b/i.exec(text.trim())
  if (!m) {
    return null
  }
  const word = m[1].toLowerCase()
  if (word === 'prefers') {
    return 'preference'
  }
  if (word === 'decided') {
    return 'decision'
  }
  return word
}

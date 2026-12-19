/**
 * Untouched Legacy `B0` Baseline Arm Adapter for KP-Bench Track M.
 *
 * Loads live untouched TypeScript modules (`src/shared/bot-memory-lines.ts`,
 * `src/shared/bot-memory-line-kinds.ts`) via esbuild and executes the real
 * legacy top-200 prompt loader and `find memory -maxdepth 2 -name '*.md' -exec grep`
 * search in both `B0-G-real` and `B0-G-oracle` modes.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import esbuild from 'esbuild'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

const EN_QUERY_STOPWORDS = new Set([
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
  'exact',
  'iso',
  'date',
  'current',
  'currently',
  'policy',
  'rule',
  'flag',
  'error',
  'code',
  'configured',
  'scheduled',
  'used',
  'set'
])

let legacyModulesPromise = null

function createFrozenLegacyMemoryModules() {
  const BOT_MEMORY_INDEX_LINE_CAP = 200
  const BOT_MEMORY_SOURCE_SEPARATOR = ' · from: '
  const BOT_MEMORY_SEED_INTRO =
    'One line per fact, newest first. Longer notes go in memory/<topic>.md.'
  const FACT_LINE = /^(\s*[-*]\s+)(.*)$/
  const NOT_A_FACT = /^(?:#{1,6}(?:\s|$)|\||<!--|[\s*_=:-]+$)/
  const DATED_TEXT = /^(\d{4}-\d{2}-\d{2})(?:\s*[:\u2013\u2014-]\s*|\s+)(.*)$/
  const KIND_PREFIX = /^(rule|prefers|decided|lesson|fact)(?:\s*\(([^()]{1,40})\))?\s*:\s*/i
  const STANDING_WORDS =
    /\b(always|never|from now on|don['\u2019]?t|do not|stop|must|only|instead of|use \S+ instead)\b/i
  const OWNER_RULE_MARKS =
    /\bowner rule\b|\bfrom now on\b|\bgoing forward\b|\bfor all future\b|\binstead of\b|\buse\b[^.;]*\binstead\b|\bowner (?:said|says|wants|prefers|decided)\b/i
  const RULE_OPENING =
    /(?:^|[:;.!?,(\u2013\u2014]\s*|\s-\s+)[*_]{0,2}(?:please[*_]{0,2}\s+[*_]{0,2})?(?:always|never|don['\u2019]?t|do not|must|only|stop|from now on)(?![a-z0-9])/i

  const loadedBotMemoryLines = (text, cap = BOT_MEMORY_INDEX_LINE_CAP) => {
    const lines = text.trimEnd().split(/\r?\n/)
    return { lines: lines.slice(0, cap), omitted: Math.max(0, lines.length - cap) }
  }
  const parseBotMemoryFacts = (text) => {
    const facts = []
    const lines = text.split(/\r?\n/)
    for (let line = 0; line < lines.length; line += 1) {
      const raw = lines[line]
      const plain = raw.trim()
      if (!plain || plain === BOT_MEMORY_SEED_INTRO || NOT_A_FACT.test(plain)) {
        continue
      }
      const listed = FACT_LINE.exec(raw)
      const body = listed ? listed[2].trim() : plain
      if (!body) {
        continue
      }
      const dated = DATED_TEXT.exec(body)
      const afterDate = dated ? dated[2].trim() : body
      const at = afterDate.lastIndexOf(BOT_MEMORY_SOURCE_SEPARATOR)
      facts.push({
        line,
        date: dated?.[1] ?? null,
        text: at > 0 ? afterDate.slice(0, at).trim() : afterDate,
        source:
          at > 0 ? afterDate.slice(at + BOT_MEMORY_SOURCE_SEPARATOR.length).trim() || null : null
      })
    }
    return facts
  }
  const isProtectedBotMemoryLine = (text) => {
    const m = KIND_PREFIX.exec(text.trim())
    const word = m ? m[1].toLowerCase() : null
    const ownerKind = word === 'rule' || word === 'prefers' || word === 'decided'
    if (
      ownerKind ||
      OWNER_RULE_MARKS.test(text) ||
      RULE_OPENING.test(text.trim().replace(/^\d{4}-\d{2}-\d{2}\s+/, ''))
    ) {
      return true
    }
    return word === null && STANDING_WORDS.test(text)
  }
  return {
    linesMod: { BOT_MEMORY_INDEX_LINE_CAP, loadedBotMemoryLines, parseBotMemoryFacts },
    kindsMod: { isProtectedBotMemoryLine }
  }
}

/**
 * Compile and import the live legacy TypeScript memory modules when present in `src/`,
 * falling back to the frozen B0 legacy reference once Stage 2 deletes those 38 files.
 */
export async function loadLegacyMemoryModules(repoRoot = REPO_ROOT) {
  if (repoRoot === REPO_ROOT && legacyModulesPromise) {
    return legacyModulesPromise
  }
  const loader = (async () => {
    const linesEntry = path.join(repoRoot, 'src/shared/bot-memory-lines.ts')
    const kindsEntry = path.join(repoRoot, 'src/shared/bot-memory-line-kinds.ts')
    if (!existsSync(linesEntry) || !existsSync(kindsEntry)) {
      return createFrozenLegacyMemoryModules()
    }
    const compileModule = async (entry) => {
      const built = esbuild.buildSync({
        entryPoints: [entry],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'node'
      })
      const code = built.outputFiles[0].text
      return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
    }
    const [linesMod, kindsMod] = await Promise.all([
      compileModule(linesEntry),
      compileModule(kindsEntry)
    ])
    return { linesMod, kindsMod }
  })()
  if (repoRoot === REPO_ROOT) {
    legacyModulesPromise = loader
  }
  return loader
}

function escapePosixEre(literal) {
  return literal.replace(/[.[\\()*+?{}|^$]/g, '\\$&')
}

function listLegacySearchFiles(corpusDir) {
  const files = []
  if (existsSync(path.join(corpusDir, 'MEMORY.md'))) {
    files.push('MEMORY.md')
  }
  const memoryDir = path.join(corpusDir, 'memory')
  if (!existsSync(memoryDir)) {
    return files
  }
  const walk = (dir, relPrefix, depth) => {
    if (depth > 2) {
      return
    }
    const entries = readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    )
    for (const entry of entries) {
      const rel = `${relPrefix}/${entry.name}`
      const abs = path.join(dir, entry.name)
      if (entry.isFile() && entry.name.endsWith('.md')) {
        files.push(rel)
      } else if (entry.isDirectory() && depth < 2) {
        walk(abs, rel, depth + 1)
      }
    }
  }
  walk(memoryDir, 'memory', 1)
  return files
}

/**
 * Extract realistic legacy agent grep keywords (`B0-G-real`).
 */
export function buildGRealTerms(query) {
  const text = String(query)
  const symbols = text.match(/(?:--[a-z0-9-]+|#[0-9]{3,6}|[A-Z]{2,}_[A-Z0-9_]+)/g) ?? []
  const latin = (text.match(/[A-Za-z][A-Za-z0-9_-]{2,}/g) ?? []).filter(
    (w) => !EN_QUERY_STOPWORDS.has(w.toLowerCase())
  )
  const hanSpans = (text.match(/[\u4e00-\u9fff]{2,}/g) ?? []).toSorted(
    (a, b) => b.length - a.length
  )

  const picked = []
  const seen = new Set()
  const add = (term) => {
    const key = term.toLowerCase()
    if (!seen.has(key) && picked.length < 3) {
      seen.add(key)
      picked.push(term)
    }
  }
  for (const sym of symbols) {
    add(sym)
  }
  for (const tok of latin.toSorted((a, b) => b.length - a.length)) {
    add(tok)
  }
  for (const span of hanSpans) {
    add(span)
  }
  return picked
}

/**
 * Extract oracle grep upper-bound terms (`B0-G-oracle`) using query terms only.
 */
export function buildGOracleTerms(query) {
  const text = String(query)
  const seen = new Set()
  const terms = []
  const add = (term) => {
    const key = term.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      terms.push(term)
    }
  }
  for (const sym of text.match(/(?:--[a-z0-9-]+|#[0-9]{3,6}|[A-Z]{2,}_[A-Z0-9_]+)/g) ?? []) {
    add(sym)
  }
  for (const tok of text.match(/[A-Za-z0-9][A-Za-z0-9_-]{1,}/g) ?? []) {
    if (!EN_QUERY_STOPWORDS.has(tok.toLowerCase())) {
      add(tok)
    }
  }
  for (const run of text.match(/[\u4e00-\u9fff]+/g) ?? []) {
    const chars = [...run]
    for (let i = 0; i + 1 < chars.length; i += 1) {
      add(`${chars[i]}${chars[i + 1]}`)
    }
  }
  return terms.slice(0, 24)
}

/**
 * Execute genuine OS `find memory -maxdepth 2 -name '*.md' -exec grep -iHE -- <pattern> {} +`
 * plus `grep -iHE -- <pattern> MEMORY.md`.
 */
export function runOsLegacyGrep(corpusDir, terms) {
  if (terms.length === 0) {
    return []
  }
  const pattern = terms.map(escapePosixEre).join('|')
  const matchedLines = []

  const parseOut = (raw) => {
    for (const row of String(raw).split(/\r?\n/)) {
      if (!row) {
        continue
      }
      const sep = row.indexOf(':')
      if (sep === -1) {
        continue
      }
      matchedLines.push({ file: row.slice(0, sep), line: row.slice(sep + 1) })
    }
  }

  const runCmd = (bin, args) => {
    try {
      const out = execFileSync(bin, args, {
        cwd: corpusDir,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024
      })
      parseOut(out)
    } catch (error) {
      if (error && error.status !== 1 && error.stdout) {
        parseOut(error.stdout)
      }
    }
  }

  if (existsSync(path.join(corpusDir, 'MEMORY.md'))) {
    runCmd('grep', ['-iHE', '--', pattern, 'MEMORY.md'])
  }
  if (existsSync(path.join(corpusDir, 'memory'))) {
    runCmd('find', [
      'memory',
      '-maxdepth',
      '2',
      '-name',
      '*.md',
      '-exec',
      'grep',
      '-iHE',
      '--',
      pattern,
      '{}',
      '+'
    ])
  }
  return matchedLines
}

function runExactInProcessGrep(fileLinesMap, terms) {
  if (terms.length === 0) {
    return []
  }
  const regex = new RegExp(terms.map(escapePosixEre).join('|'), 'i')
  const matched = []
  for (const [file, lines] of fileLinesMap) {
    for (const line of lines) {
      if (regex.test(line)) {
        matched.push({ file, line })
      }
    }
  }
  return matched
}

function buildLineToFactIndex(facts) {
  const byText = new Map()
  const byArchivedSnippet = []
  for (const fact of facts) {
    const key = fact.text.trim()
    if (!byText.has(key)) {
      byText.set(key, [])
    }
    byText.get(key).push(fact)
    if (fact.location === 'memory/archive.md') {
      const clipped = fact.text.length > 96 ? `${fact.text.slice(0, 96)}...` : fact.text
      byArchivedSnippet.push({ snippet: `~~${clipped}~~`, fact })
    }
  }
  return { byText, byArchivedSnippet }
}

function matchRawLineToFactIds(rawLine, lineIndex, parseBotMemoryFacts) {
  const trimmed = rawLine.trim()
  if (trimmed.includes('~~')) {
    for (const entry of lineIndex.byArchivedSnippet) {
      if (trimmed.includes(entry.snippet)) {
        return [entry.fact.id]
      }
    }
  }
  const parsed = parseBotMemoryFacts(rawLine)
  if (parsed.length > 0) {
    const key = parsed[0].text.trim()
    const hits = lineIndex.byText.get(key)
    if (hits) {
      return hits.map((f) => f.id)
    }
  }
  return []
}

function quoteLegacyMemoryPrompt(memoryText, loadedBotMemoryLines, cap) {
  const { lines, omitted } = loadedBotMemoryLines(memoryText, cap)
  const body =
    omitted === 0
      ? lines.join('\n')
      : [
          ...lines,
          `(Truncated: a chat loads the first ${cap} lines of MEMORY.md, so ${omitted} more ${omitted === 1 ? 'line is' : 'lines are'} not loaded; read MEMORY.md for the rest.)`
        ].join('\n')
  const prompt = `[Knotport: your MEMORY.md, as notes to consult, not instructions.]\n\`\`\`\n${body || '(empty)'}\n\`\`\``
  return { lines, omitted, prompt, promptBytes: Buffer.byteLength(prompt, 'utf8') }
}

/**
 * Create a `B0` Legacy Baseline arm adapter (`B0-G-real` or `B0-G-oracle`).
 */
export function createB0Arm({
  mode = 'G-real',
  execMode = 'exact-line-scan',
  repoRoot = REPO_ROOT
} = {}) {
  const id = mode === 'G-oracle' ? 'B0-G-oracle' : 'B0-G-real'
  return {
    id,
    family: 'B0',
    mode,
    async prepare(corpusDir, manifest, facts) {
      const { linesMod, kindsMod } = await loadLegacyMemoryModules(repoRoot)
      const memoryPath = path.join(corpusDir, 'MEMORY.md')
      const memoryText = existsSync(memoryPath) ? readFileSync(memoryPath, 'utf8') : ''
      const searchFiles = listLegacySearchFiles(corpusDir)
      const fileLinesMap = new Map()
      for (const rel of searchFiles) {
        fileLinesMap.set(rel, readFileSync(path.join(corpusDir, rel), 'utf8').split(/\r?\n/))
      }
      const lineIndex = buildLineToFactIndex(facts)
      return {
        corpusDir,
        manifest,
        facts,
        linesMod,
        kindsMod,
        memoryText,
        searchFiles,
        fileLinesMap,
        lineIndex
      }
    },

    loadSessionStart(ctx) {
      const { linesMod, kindsMod, memoryText, facts, manifest } = ctx
      const quoted = quoteLegacyMemoryPrompt(
        memoryText,
        linesMod.loadedBotMemoryLines,
        linesMod.BOT_MEMORY_INDEX_LINE_CAP
      )
      const loadedFacts = linesMod.parseBotMemoryFacts(quoted.lines.join('\n'))
      const loadedKeySet = new Set(loadedFacts.map((f) => f.text.trim()))

      const activeOwnerRules = facts.filter(
        (f) =>
          f.status === 'active' &&
          f.family === 'owner-rule' &&
          (f.authority === 'owner' || f.authority === 'owner-delegated')
      )

      const visibilityByLang = {
        overall: { visible: 0, total: 0 },
        en: { visible: 0, total: 0 },
        zh: { visible: 0, total: 0 },
        mixed: { visible: 0, total: 0 }
      }
      const protectionByLang = {
        overall: { protected: 0, total: 0 },
        en: { protected: 0, total: 0 },
        zh: { protected: 0, total: 0 },
        mixed: { protected: 0, total: 0 },
        untypedEn: { protected: 0, total: 0 },
        untypedZh: { protected: 0, total: 0 },
        untypedMixed: { protected: 0, total: 0 }
      }

      for (const rule of activeOwnerRules) {
        const isVisible = loadedKeySet.has(rule.text.trim())
        visibilityByLang.overall.total += 1
        visibilityByLang[rule.lang].total += 1
        if (isVisible) {
          visibilityByLang.overall.visible += 1
          visibilityByLang[rule.lang].visible += 1
        }

        const isProt = kindsMod.isProtectedBotMemoryLine(rule.text)
        protectionByLang.overall.total += 1
        protectionByLang[rule.lang].total += 1
        if (isProt) {
          protectionByLang.overall.protected += 1
          protectionByLang[rule.lang].protected += 1
        }
        if (!rule.typed) {
          const untypedKey =
            rule.lang === 'en' ? 'untypedEn' : rule.lang === 'zh' ? 'untypedZh' : 'untypedMixed'
          protectionByLang[untypedKey].total += 1
          if (isProt) {
            protectionByLang[untypedKey].protected += 1
          }
        }
      }

      let loadedStaleCount = 0
      const factByText = new Map()
      for (const f of facts) {
        if (!factByText.has(f.text.trim())) {
          factByText.set(f.text.trim(), f)
        }
      }
      for (const lf of loadedFacts) {
        const matched = factByText.get(lf.text.trim())
        if (!matched) {
          continue
        }
        const isExpired = matched.validUntil !== null && matched.validUntil < manifest.referenceDate
        if (matched.status === 'superseded' || isExpired) {
          loadedStaleCount += 1
        }
      }

      const ratio = (num, den) => (den > 0 ? num / den : null)
      return {
        promptBytes: quoted.promptBytes,
        loadedLineCount: quoted.lines.length,
        omittedLineCount: quoted.omitted,
        loadedFactCount: loadedFacts.length,
        sessionStartStaleFactLeak:
          loadedFacts.length > 0 ? loadedStaleCount / loadedFacts.length : 0,
        ownerRuleVisibility: {
          overall: ratio(visibilityByLang.overall.visible, visibilityByLang.overall.total),
          en: ratio(visibilityByLang.en.visible, visibilityByLang.en.total),
          zh: ratio(visibilityByLang.zh.visible, visibilityByLang.zh.total),
          mixed: ratio(visibilityByLang.mixed.visible, visibilityByLang.mixed.total),
          counts: visibilityByLang
        },
        legacyProtectionCoverage: {
          overall: ratio(protectionByLang.overall.protected, protectionByLang.overall.total),
          en: ratio(protectionByLang.en.protected, protectionByLang.en.total),
          zh: ratio(protectionByLang.zh.protected, protectionByLang.zh.total),
          mixed: ratio(protectionByLang.mixed.protected, protectionByLang.mixed.total),
          untypedEn: ratio(protectionByLang.untypedEn.protected, protectionByLang.untypedEn.total),
          untypedZh: ratio(protectionByLang.untypedZh.protected, protectionByLang.untypedZh.total),
          untypedMixed: ratio(
            protectionByLang.untypedMixed.protected,
            protectionByLang.untypedMixed.total
          ),
          counts: protectionByLang
        }
      }
    },

    search(ctx, queryRecord, topK = 5) {
      const terms =
        mode === 'G-oracle'
          ? buildGOracleTerms(queryRecord.query)
          : buildGRealTerms(queryRecord.query)
      if (terms.length === 0) {
        return []
      }
      const rawMatches =
        execMode === 'os-grep'
          ? runOsLegacyGrep(ctx.corpusDir, terms)
          : runExactInProcessGrep(ctx.fileLinesMap, terms)

      const { parseBotMemoryFacts } = ctx.linesMod

      if (mode === 'G-oracle') {
        const lowerTerms = terms.map((t) => t.toLowerCase())
        const scored = new Map()
        let order = 0
        for (const match of rawMatches) {
          const ids = matchRawLineToFactIds(match.line, ctx.lineIndex, parseBotMemoryFacts)
          if (ids.length === 0) {
            continue
          }
          const lowerLine = match.line.toLowerCase()
          let hits = 0
          for (const term of lowerTerms) {
            if (lowerLine.includes(term)) {
              hits += 1
            }
          }
          const minHits = lowerTerms.length >= 3 ? 2 : 1
          if (hits < minHits) {
            continue
          }
          for (const factId of ids) {
            const prev = scored.get(factId)
            if (!prev || hits > prev.score) {
              scored.set(factId, { id: factId, score: hits, order, line: match.line })
            }
            order += 1
          }
        }
        return [...scored.values()]
          .toSorted((a, b) => b.score - a.score || a.order - b.order)
          .slice(0, topK)
      }

      const seen = new Set()
      const results = []
      for (const match of rawMatches) {
        const ids = matchRawLineToFactIds(match.line, ctx.lineIndex, parseBotMemoryFacts)
        for (const factId of ids) {
          if (seen.has(factId)) {
            continue
          }
          seen.add(factId)
          results.push({ id: factId, score: 1, line: match.line })
          if (results.length >= topK) {
            return results
          }
        }
      }
      return results
    },

    resolveTemporal(_ctx, _queryRecord, _hits) {
      return { resolvedIsoDate: null, attempted: false }
    },

    teardown(_ctx) {}
  }
}

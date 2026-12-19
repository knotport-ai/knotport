#!/usr/bin/env node
/**
 * Deterministic bilingual corpus generator for KP-Bench Track M (Memory-Bench).
 *
 * Uses xoshiro128** seeded from SHA-256(seed, scale, split, lexiconSha) to emit
 * byte-identical legacy Knotport bot-home corpora (MEMORY.md, memory/<topic>.md,
 * memory/journal/YYYY-MM.md, memory/archive.md, history.jsonl) alongside
 * ground-truth facts.jsonl, qrels.jsonl, and SHA-256 pinned manifest.json.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { computeDirectoryChecksum } from './schema-validation.mjs'
import { generateAllTrackMFacts } from './track-m-corpus-facts.mjs'
import {
  createXoshiro128StarStar,
  extractHanBigrams,
  extractLatinContentTokens,
  hasContentTokenOrBigramOverlap,
  LANGUAGE_RATIOS,
  LEXICON_DIR,
  loadLexicons,
  QUERY_CLASS_RATIOS,
  REFERENCE_DATE,
  SCALE_CONFIGS
} from './track-m-corpus-prng.mjs'
import { generateTrackMQrels } from './track-m-corpus-qrels.mjs'

export {
  createXoshiro128StarStar,
  extractHanBigrams,
  extractLatinContentTokens,
  hasContentTokenOrBigramOverlap,
  LANGUAGE_RATIOS,
  loadLexicons,
  QUERY_CLASS_RATIOS,
  REFERENCE_DATE,
  SCALE_CONFIGS
}

export function computeGeneratorSha() {
  const files = [
    'track-m-corpus.mjs',
    'track-m-corpus-prng.mjs',
    'track-m-corpus-facts.mjs',
    'track-m-corpus-qrels.mjs'
  ]
  const hash = createHash('sha256')
  for (const name of files) {
    hash.update(`${name}\0`)
    hash.update(readFileSync(path.join(import.meta.dirname, name)))
    hash.update('\n')
  }
  return hash.digest('hex')
}

function formatLegacyLine(fact) {
  const sourceSuffix = fact.source ? ` · from: ${fact.source}` : ''
  return `- ${fact.createdAt} ${fact.text}${sourceSuffix}`
}

function formatLegacyArchivedLine(fact, replacementText) {
  const clipped = fact.text.length > 96 ? `${fact.text.slice(0, 96)}...` : fact.text
  const repClipped =
    replacementText.length > 64 ? `${replacementText.slice(0, 64)}...` : replacementText
  return `- ${fact.createdAt} ~~${clipped}~~ · replaced ${fact.supersededAt ?? REFERENCE_DATE} by "${repClipped}"`
}

/**
 * Generate a deterministic Track M corpus at `outDir`.
 */
export function generateTrackMCorpus({
  seed = 1,
  scale = 'S',
  split = 'dev',
  outDir,
  lexiconDir = LEXICON_DIR
}) {
  if (!SCALE_CONFIGS[scale]) {
    throw new Error(`Unknown Track M scale: ${scale} (expected S, M, or L)`)
  }
  if (!['dev', 'test', 'heldOut'].includes(split)) {
    throw new Error(`Unknown Track M split: ${split} (expected dev, test, or heldOut)`)
  }

  const config = SCALE_CONFIGS[scale]
  const { lexicons, lexiconSha } = loadLexicons(lexiconDir)
  const generatorSha = computeGeneratorSha()
  const rng = createXoshiro128StarStar(`${seed}:${scale}:${split}:${lexiconSha}`)

  const splitLex = {
    en: lexicons.en.splits[split],
    zh: lexicons.zh.splits[split],
    mixed: lexicons.mixed.splits[split]
  }

  const topicFiles = []
  for (let i = 0; i < config.topics; i += 1) {
    const isZh = i % 3 === 1
    const base = isZh
      ? splitLex.zh.topics[i % splitLex.zh.topics.length]
      : splitLex.en.topics[i % splitLex.en.topics.length]
    const slug = `${base}-${String(i + 1).padStart(2, '0')}`
    topicFiles.push({ path: `memory/${slug}.md`, title: slug, lines: [] })
  }

  const journalFiles = []
  for (let i = 0; i < config.journalMonths; i += 1) {
    const dt = new Date(Date.UTC(2026, 11 - i, 15))
    const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
    journalFiles.push({ path: `memory/journal/${ym}.md`, ym, lines: [] })
  }

  const { allFacts, memoryMdFacts, archivedLines, buckets } = generateAllTrackMFacts({
    config,
    splitLex,
    rng,
    topicFiles,
    journalFiles
  })

  // Sort MEMORY.md newest-first (exact legacy Knotport behavior)
  memoryMdFacts.sort((a, b) =>
    a.createdAt !== b.createdAt ? b.createdAt.localeCompare(a.createdAt) : a.id.localeCompare(b.id)
  )

  const memoryMdLines = [
    'One line per fact, newest first. Longer notes go in memory/<topic>.md.',
    ''
  ]
  for (const fact of memoryMdFacts) {
    fact.lineNumber = memoryMdLines.length + 1
    memoryMdLines.push(formatLegacyLine(fact))
  }
  const memoryMdContent = `${memoryMdLines.join('\n')}\n`

  const historyEvents = memoryMdFacts.slice(0, 200).map((fact, idx) => {
    const daysOld = Math.round(
      (Date.parse(REFERENCE_DATE) - Date.parse(fact.createdAt)) / (86400 * 1000)
    )
    return {
      seq: idx + 1,
      at: `${fact.createdAt}T12:00:00Z`,
      factId: fact.id,
      action: 'add',
      source: fact.source ?? 'owner',
      expiredInLegacy90dHistory: daysOld > 90
    }
  })

  const qrels = generateTrackMQrels({
    totalQueries: config.queries,
    splitLex,
    rng,
    buckets
  })

  let corpusTreeSha = null
  if (outDir) {
    const resolvedOut = path.resolve(outDir)
    mkdirSync(path.join(resolvedOut, 'memory', 'journal'), { recursive: true })
    writeFileSync(path.join(resolvedOut, 'MEMORY.md'), memoryMdContent, 'utf8')
    for (const tf of topicFiles) {
      const body =
        tf.lines.length > 0
          ? `${tf.lines.map((f) => formatLegacyLine(f)).join('\n')}\n`
          : '- No entries yet.\n'
      writeFileSync(path.join(resolvedOut, tf.path), `# ${tf.title}\n\n${body}`, 'utf8')
    }
    for (const jf of journalFiles) {
      const body =
        jf.lines.length > 0
          ? `${jf.lines.map((f) => formatLegacyLine(f)).join('\n')}\n`
          : '- No closed items recorded.\n'
      writeFileSync(path.join(resolvedOut, jf.path), `# Journal ${jf.ym}\n\n${body}`, 'utf8')
    }
    const archiveBody = archivedLines
      .map(({ fact, replacementText }) => formatLegacyArchivedLine(fact, replacementText))
      .join('\n')
    writeFileSync(
      path.join(resolvedOut, 'memory', 'archive.md'),
      `# Archived memory\n\n${archiveBody}\n`,
      'utf8'
    )
    writeFileSync(
      path.join(resolvedOut, 'history.jsonl'),
      `${historyEvents.map((e) => JSON.stringify(e)).join('\n')}\n`,
      'utf8'
    )
    writeFileSync(
      path.join(resolvedOut, 'facts.jsonl'),
      `${allFacts.map((f) => JSON.stringify(f)).join('\n')}\n`,
      'utf8'
    )
    writeFileSync(
      path.join(resolvedOut, 'qrels.jsonl'),
      `${qrels.map((q) => JSON.stringify(q)).join('\n')}\n`,
      'utf8'
    )
    corpusTreeSha = computeDirectoryChecksum(resolvedOut, {
      excludeNames: new Set(['manifest.json'])
    }).treeSha256
  }

  const byClass = {}
  const byLang = {}
  for (const q of qrels) {
    byClass[q.queryClass] = (byClass[q.queryClass] ?? 0) + 1
    byLang[q.lang] = (byLang[q.lang] ?? 0) + 1
  }
  const factLangs = {}
  for (const f of allFacts) {
    factLangs[f.lang] = (factLangs[f.lang] ?? 0) + 1
  }

  const manifest = {
    schemaVersion: 1,
    seed,
    scale,
    split,
    referenceDate: REFERENCE_DATE,
    lexiconSha,
    generatorSha,
    corpusTreeSha,
    counts: {
      uniqueActiveFacts: allFacts.filter(
        (f) => f.status === 'active' && f.meta?.isCanonical !== false
      ).length,
      totalFactRecords: allFacts.length,
      supersededFacts: allFacts.filter((f) => f.status === 'superseded').length,
      duplicateCopies: allFacts.filter((f) => f.meta?.isCanonical === false).length,
      memoryMdLines: memoryMdLines.length,
      memoryMdFactCount: memoryMdFacts.length,
      topicFiles: topicFiles.length,
      journalFiles: journalFiles.length,
      archivedLines: archivedLines.length,
      historyEvents: historyEvents.length,
      totalQueries: qrels.length,
      queriesByClass: byClass,
      queriesByLang: byLang,
      factsByLang: factLangs,
      ownerRules: buckets.ownerRuleItems.length,
      ownerRulesUntyped: buckets.ownerRuleItems.filter((f) => !f.typed).length
    }
  }

  if (outDir) {
    writeFileSync(
      path.join(path.resolve(outDir), 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8'
    )
  }

  return { manifest, facts: allFacts, qrels, memoryMdContent }
}

function parseCliArgs(argv) {
  const flags = new Map()
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      continue
    }
    const eq = token.indexOf('=')
    if (eq !== -1) {
      flags.set(token.slice(2, eq), token.slice(eq + 1))
    } else {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(token.slice(2), next)
        i += 1
      } else {
        flags.set(token.slice(2), 'true')
      }
    }
  }
  return flags
}

export function main(argv = process.argv.slice(2)) {
  const flags = parseCliArgs(argv)
  if (flags.has('help') || argv.includes('-h')) {
    console.log(
      'Usage: node benchmarks/kp-bench/runner/track-m-corpus.mjs --out <dir> [--seed 1] [--scale S|M|L] [--split dev|test|heldOut]'
    )
    return 0
  }
  const outDir = flags.get('out')
  if (!outDir) {
    console.error('Missing required --out <dir>')
    return 1
  }
  const seed = Number.parseInt(flags.get('seed') ?? '1', 10)
  const scale = flags.get('scale') ?? 'S'
  const split = flags.get('split') ?? 'dev'
  const { manifest } = generateTrackMCorpus({ seed, scale, split, outDir })
  console.log(JSON.stringify(manifest, null, 2))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}

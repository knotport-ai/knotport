/**
 * Automated G6 Code-Deletion & Zero-Regex Static Checker for KP-Bench Track M.
 *
 * Audits live production bot-memory TypeScript files against the 43-file /
 * 5,829-LoC legacy B0 baseline and verifies zero keyword-guessing regexes,
 * zero dual Tidy-up/.knotport-memory-pilot modes, and zero adversarial
 * turn-end file put-back loops.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

export const LEGACY_MEMORY_AUDIT_BASELINE = Object.freeze({
  totalFiles: 43,
  totalLoc: 5829,
  deleteFiles: Object.freeze([
    'src/main/bots/bot-memory-record.ts',
    'src/main/bots/bot-memory-readd-guard.ts',
    'src/main/bots/bot-memory-line-words.ts',
    'src/main/bots/bot-turn-end-memory.ts',
    'src/main/bots/bot-turn-memory-receipt.ts',
    'src/main/bots/bot-turn-memory-update.ts',
    'src/shared/bot-memory-lines.ts',
    'src/shared/bot-memory-line-kinds.ts',
    'src/shared/bot-memory-anchors.ts',
    'src/shared/bot-memory-fences.ts',
    'src/shared/bot-memory-quick-add.ts',
    'src/shared/bots/bot-memory-archive.ts',
    'src/main/bots/bot-memory-status-migration.ts',
    'src/main/bots/bot-memory-salvage.ts',
    'src/main/bots/bot-memory-salvage-store.ts',
    'src/main/bots/bot-memory-history.ts',
    'src/shared/bots/bot-memory-history.ts',
    'src/shared/bots/bot-memory-history-copy.ts',
    'src/shared/bots/bot-memory-updated-note.ts',
    'src/main/bots/bot-memory-ops.ts',
    'src/main/bots/bot-memory-ops-pilot.ts',
    'src/main/bots/bot-memory-ops-reply.ts',
    'src/main/bots/bot-memory-tidy-up.ts',
    'src/main/bots/bot-memory-tidy-up-draft.ts',
    'src/main/bots/bot-memory-tidy-up-runner.ts',
    'src/main/bots/bot-memory-tidy-up-apply.ts',
    'src/main/bots/bot-memory-tidy-up-runtime.ts',
    'src/main/bots/bot-memory-tidy-up-completion.ts',
    'src/main/bots/bot-tidy-up-slots.ts',
    'src/main/bots/bot-memory-tidy-up-reply.ts',
    'src/main/bots/bot-memory-tidy-up-ops-prompt.ts',
    'src/main/bots/bot-memory-tidy-up-format.ts',
    'src/main/bots/bot-memory-tidy-up-runner-deps.ts',
    'src/main/bots/bot-memory-tidy-up-failures.ts',
    'src/main/bots/bot-memory-tidy-up-groups.ts',
    'src/main/bots/bot-memory-tidy-up-home-reads.ts',
    'src/main/bots/bot-memory-tidy-up-abandoned.ts',
    'src/shared/bots/bot-tidy-up.ts'
  ]),
  replaceFiles: Object.freeze([
    'src/main/runtime/rpc/methods/bots-memory.ts',
    'src/main/runtime/rpc/methods/bots-tidy-up.ts',
    'src/shared/bots/bot-memory-source.ts'
  ]),
  keepFiles: Object.freeze([
    'src/main/bots/bot-memory-journal.ts',
    'src/main/bots/bot-memory-journal-runtime.ts'
  ])
})

const KEYWORD_GUESSING_PATTERNS = Object.freeze([
  {
    id: 'standing-words-regex',
    pattern: /\bSTANDING_WORDS\b|\bOWNER_RULE_MARKS\b|\bRULE_OPENING\b/g,
    detail: 'English rule-keyword protection heuristic regex'
  },
  {
    id: 'status-markers-regex',
    pattern: /\bSTATUS_MARKERS\b|\bstatusMarkerCount\b/g,
    detail: 'Regex status-line marker counter heuristic'
  },
  {
    id: 'salvage-verb-regex',
    pattern: /\bDECISION_VERBS\b|\bOWNER_DECISION_PATTERN\b|\bsalvage(?:Owner|Memory|Plan)/gi,
    detail: 'English salvage verb apology heuristic'
  },
  {
    id: 'cjk-rule-regex',
    pattern: /\/[^/\n]*\\u4e00-\\u9fff[^/\n]*(?:rule|owner|protect|standing)[^/\n]*\//gi,
    detail: 'CJK keyword-guessing rule regex'
  }
])

const DUAL_TIDY_UP_PATTERNS = Object.freeze([
  {
    id: 'memory-pilot-marker',
    pattern: /\.knotport-memory-pilot/g,
    detail: 'Legacy .knotport-memory-pilot opt-in switch'
  },
  {
    id: 'tidy-up-draft-mode',
    pattern: /\b(?:bot-memory-tidy-up-draft|bot-memory-ops-pilot)\b/g,
    detail: 'Dual Tidy-up / Ops-pilot mode reference'
  }
])

const ADVERSARIAL_PUTBACK_PATTERNS = Object.freeze([
  {
    id: 'memory-put-back',
    pattern: /\bbotMemoryPutBack\b|\btagBotMemoryFile\b/g,
    detail: 'Adversarial turn-end file put-back loop'
  },
  {
    id: 'readd-guard',
    pattern: /\bbot-memory-readd-guard\b|\breaddGuard\b/g,
    detail: 'Legacy 14-day re-add guard compensation'
  }
])

function countNewlines(text) {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      count += 1
    }
  }
  return count
}

function walkTsProductionFiles(rootDir, relDir) {
  const absDir = path.join(rootDir, relDir)
  if (!existsSync(absDir)) {
    return []
  }
  const results = []
  const walk = (curAbs, curRel) => {
    const entries = readdirSync(curAbs, { withFileTypes: true }).toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    )
    for (const entry of entries) {
      const nextAbs = path.join(curAbs, entry.name)
      const nextRel = `${curRel}/${entry.name}`
      if (entry.isDirectory()) {
        walk(nextAbs, nextRel)
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.spec.ts') &&
        !entry.name.endsWith('.d.ts')
      ) {
        results.push(nextRel)
      }
    }
  }
  walk(absDir, relDir)
  return results
}

function discoverMemoryProductionFiles(repoRoot) {
  const discovered = new Set()

  for (const group of [
    LEGACY_MEMORY_AUDIT_BASELINE.deleteFiles,
    LEGACY_MEMORY_AUDIT_BASELINE.replaceFiles,
    LEGACY_MEMORY_AUDIT_BASELINE.keepFiles
  ]) {
    for (const rel of group) {
      if (existsSync(path.join(repoRoot, rel))) {
        discovered.add(rel)
      }
    }
  }

  for (const rel of walkTsProductionFiles(repoRoot, 'src/main/bots/memory')) {
    discovered.add(rel)
  }
  for (const rel of walkTsProductionFiles(repoRoot, 'src/shared/bot-memory')) {
    discovered.add(rel)
  }

  const topScanDirs = ['src/main/bots', 'src/shared', 'src/shared/bots']
  for (const dir of topScanDirs) {
    const absDir = path.join(repoRoot, dir)
    if (!existsSync(absDir)) {
      continue
    }
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) {
        continue
      }
      if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.spec.ts')) {
        continue
      }
      if (/^bot-(?:memory|tidy-up|turn-end-memory|turn-memory-)/.test(entry.name)) {
        discovered.add(`${dir}/${entry.name}`)
      }
    }
  }

  return [...discovered].toSorted()
}

function scanPatterns(filesWithText, patterns) {
  const hits = []
  for (const { file, text } of filesWithText) {
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const trimmed = line.trim()
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        continue
      }
      for (const spec of patterns) {
        const rx = new RegExp(spec.pattern.source, spec.pattern.flags)
        for (const m of line.matchAll(rx)) {
          hits.push({
            file,
            line: i + 1,
            ruleId: spec.id,
            detail: spec.detail,
            match: m[0]
          })
        }
      }
    }
  }
  return hits
}

/**
 * Audit live production bot-memory files against the 43-file / 5,829-LoC B0 baseline.
 */
export function runG6StaticAudit({ repoRoot = REPO_ROOT } = {}) {
  const files = discoverMemoryProductionFiles(repoRoot)
  const filesWithText = []
  let currentLoc = 0
  const fileCounts = []

  for (const rel of files) {
    const text = readFileSync(path.join(repoRoot, rel), 'utf8')
    const loc = countNewlines(text)
    currentLoc += loc
    fileCounts.push({ file: rel, loc })
    filesWithText.push({ file: rel, text })
  }

  const remainingDeleteFiles = LEGACY_MEMORY_AUDIT_BASELINE.deleteFiles.filter((rel) =>
    existsSync(path.join(repoRoot, rel))
  )
  const legacyFilesDeleted =
    LEGACY_MEMORY_AUDIT_BASELINE.deleteFiles.length - remainingDeleteFiles.length
  const netLocReductionPct = Number(
    ((1 - currentLoc / LEGACY_MEMORY_AUDIT_BASELINE.totalLoc) * 100).toFixed(2)
  )

  const keywordRegexHits = scanPatterns(filesWithText, KEYWORD_GUESSING_PATTERNS)
  const dualTidyUpHits = scanPatterns(filesWithText, DUAL_TIDY_UP_PATTERNS)
  const adversarialPutBackHits = scanPatterns(filesWithText, ADVERSARIAL_PUTBACK_PATTERNS)

  const checks = [
    {
      id: 'g6:loc-reduction',
      pass: netLocReductionPct >= 60,
      detail: `Production LoC=${currentLoc} vs B0=${LEGACY_MEMORY_AUDIT_BASELINE.totalLoc} (reduction=${netLocReductionPct}%, gate >= 60%)`
    },
    {
      id: 'g6:legacy-files-deleted',
      pass: legacyFilesDeleted >= 30,
      detail: `Deleted ${legacyFilesDeleted}/${LEGACY_MEMORY_AUDIT_BASELINE.deleteFiles.length} legacy files (gate >= 30)`
    },
    {
      id: 'g6:zero-keyword-regexes',
      pass: keywordRegexHits.length === 0,
      detail: `Language/keyword-guessing regex hits=${keywordRegexHits.length} (gate === 0)`
    },
    {
      id: 'g6:zero-dual-tidy-up-pilot',
      pass: dualTidyUpHits.length === 0,
      detail: `Dual Tidy-up / .knotport-memory-pilot hits=${dualTidyUpHits.length} (gate === 0)`
    },
    {
      id: 'g6:zero-adversarial-put-back',
      pass: adversarialPutBackHits.length === 0,
      detail: `Adversarial put-back / readd-guard hits=${adversarialPutBackHits.length} (gate === 0)`
    }
  ]

  return {
    baselineFiles: LEGACY_MEMORY_AUDIT_BASELINE.totalFiles,
    baselineLoc: LEGACY_MEMORY_AUDIT_BASELINE.totalLoc,
    currentFiles: files.length,
    currentLoc,
    netLocReductionPct,
    legacyDeleteLedgerTotal: LEGACY_MEMORY_AUDIT_BASELINE.deleteFiles.length,
    legacyFilesDeleted,
    legacyFilesRemaining: remainingDeleteFiles.length,
    keywordGuessingRegexCount: keywordRegexHits.length,
    dualTidyUpPilotCount: dualTidyUpHits.length,
    adversarialPutBackCount: adversarialPutBackHits.length,
    keywordRegexHits,
    dualTidyUpHits,
    adversarialPutBackHits,
    files: fileCounts,
    pass: checks.every((c) => c.pass),
    checks
  }
}

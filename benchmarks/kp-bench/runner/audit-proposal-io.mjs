/**
 * Shared I/O for the proposal-only audit runners (`prompt-audit.mjs`,
 * `harness-audit.mjs`): the output-path guard that keeps proposals out of
 * tracked code, fenced data blocks for tool-free prompts, proposal artifact
 * writing, and `--flag value` parsing.
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const MAX_TARGET_EXCERPT_LINES = 24
const DEFAULT_CYCLE_DAYS = 14

const COMMAND_TO_GUIDE_HINTS = [
  ['knotport orchestration', 'skill-guides/knotport-orchestration.md'],
  ['knotport bot', 'skill-guides/knotport-cli/references/bots.md'],
  ['knotport automations', 'skill-guides/knotport-cli/references/automations.md'],
  ['knotport browser', 'skill-guides/knotport-cli/references/browser.md'],
  ['knotport computer', 'skill-guides/knotport-computer-use.md'],
  ['knotport terminal', 'skill-guides/knotport-cli.md'],
  ['knotport worktree', 'skill-guides/knotport-cli.md'],
  ['knotport friction', 'src/cli/specs/friction.ts'],
  ['knotport linear', 'skill-guides/knotport-linear.md'],
  ['knotport plugin', 'skill-guides/knotport-plugin-authoring.md'],
  ['knotport ', 'skill-guides/knotport-cli.md']
]

const PROVENANCE_LINE_PATTERN =
  /(?:<!--\s*provenance:\s*(.+?)\s*-->|\/\/\s*provenance:\s*(.+?)\s*$)/i

function toPosixRelative(filePath, repoRoot) {
  const rel = path.relative(repoRoot, filePath).split(path.sep).join('/')
  return rel.startsWith('./') ? rel.slice(2) : rel
}

const PROTECTED_REPO_PREFIXES = Object.freeze([
  'src/',
  'skill-guides/',
  'config/',
  'mobile/',
  'native/',
  'packages/',
  'resources/',
  'tests/',
  'benchmarks/kp-bench/runner/',
  'benchmarks/kp-bench/schema/',
  'benchmarks/kp-bench/tasks/',
  'benchmarks/kp-bench/conditions/',
  'benchmarks/kp-bench/fixtures/',
  'benchmarks/kp-bench/adapters/',
  'benchmarks/kp-bench/tests/'
])

/**
 * Guard preventing proposal-only runners from writing into tracked repository
 * code, prompt, config, or benchmark definition directories.
 */
export function assertSafeProposalOutputPath(outputPath, repoRoot = DEFAULT_REPO_ROOT) {
  const resolvedOut = path.resolve(outputPath)
  const resolvedRepo = path.resolve(repoRoot)
  const rel = path.relative(resolvedRepo, resolvedOut).split(path.sep).join('/')
  if (rel === '' || rel === '.') {
    throw new Error('Refusing to write proposal artifacts to the repository root directory.')
  }
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    const normalized = rel.endsWith('/') ? rel : `${rel}/`
    for (const prefix of PROTECTED_REPO_PREFIXES) {
      if (normalized.startsWith(prefix) || rel === prefix.slice(0, -1)) {
        throw new Error(
          `Refusing to write proposal output inside protected repository path "${rel}". Pass an external directory (for example under /tmp or an out-of-tree proposals folder).`
        )
      }
    }
    if (rel === 'README.md' || rel === 'benchmarks/kp-bench/README.md' || rel === 'package.json') {
      throw new Error(`Refusing to overwrite protected repository file "${rel}".`)
    }
  }
  return resolvedOut
}

/** Fence untrusted text with a backtick run longer than any run inside it. */
export function fenceDataBlock(text) {
  const maxRun = Math.max(0, ...(String(text).match(/`{3,}/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, maxRun + 1))
  return `${fence}\n${text}\n${fence}`
}

/**
 * Write a proposal as JSON plus a Markdown twin. `proposalOut` may name a
 * `.json` file, a `.md` file, or a directory that receives `<baseName>.json`
 * and `<baseName>.md`. Returns the written paths.
 */
export function writeProposalArtifacts({ proposal, markdown, proposalOut, repoRoot, baseName }) {
  const writtenFiles = []
  const json = `${JSON.stringify(proposal, null, 2)}\n`
  const safeOut = assertSafeProposalOutputPath(proposalOut, repoRoot)
  if (safeOut.endsWith('.json') || safeOut.endsWith('.md')) {
    mkdirSync(path.dirname(safeOut), { recursive: true })
    const jsonPath = safeOut.replace(/\.md$/, '.json')
    const mdPath = safeOut.replace(/\.json$/, '.md')
    const [first, second] = safeOut.endsWith('.json')
      ? [
          [jsonPath, json],
          [mdPath, markdown]
        ]
      : [
          [mdPath, markdown],
          [jsonPath, json]
        ]
    for (const [file, text] of [first, second]) {
      writeFileSync(file, text, 'utf8')
      writtenFiles.push(file)
    }
    return writtenFiles
  }
  mkdirSync(safeOut, { recursive: true })
  const jsonPath = path.join(safeOut, `${baseName}.json`)
  const mdPath = path.join(safeOut, `${baseName}.md`)
  writeFileSync(jsonPath, json, 'utf8')
  writeFileSync(mdPath, markdown, 'utf8')
  writtenFiles.push(jsonPath, mdPath)
  return writtenFiles
}

/** Parse `--flag value`, `--flag=value` and bare `--flag` (as `'true'`) into a Map. */
export function parseCliArgs(argv) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      continue
    }
    const eqIndex = token.indexOf('=')
    if (eqIndex !== -1) {
      flags.set(token.slice(2, eqIndex), token.slice(eqIndex + 1))
      continue
    }
    const next = argv[index + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(token.slice(2), next)
      index += 1
    } else {
      flags.set(token.slice(2), 'true')
    }
  }
  return flags
}

/** Read `config/prompt-budget-baseline.txt` read-only for line-cap annotations. */
export function readPromptBudgetMap(repoRoot = DEFAULT_REPO_ROOT) {
  const budgetFile = path.join(repoRoot, 'config', 'prompt-budget-baseline.txt')
  const budgets = new Map()
  if (!existsSync(budgetFile)) {
    return budgets
  }
  for (const rawLine of readFileSync(budgetFile, 'utf8').split(/\r?\n/)) {
    const match = /^(\d+)\s+([^\s#]+)/.exec(rawLine.trim())
    if (match && !match[2].includes(':')) {
      budgets.set(match[2], Number.parseInt(match[1], 10))
    }
  }
  return budgets
}

/** Resolve a friction `where_ref` to a repo-relative target path (strictly read-only). */
export function resolveTargetReference(whereRef, repoRoot = DEFAULT_REPO_ROOT) {
  const cleaned = String(whereRef ?? '').trim()
  const resolvedRoot = path.resolve(repoRoot)

  const tryRepoFile = (candidate) => {
    const normalized = candidate.replace(/^\/+/, '').split('#')[0].split(':')[0]
    if (!normalized || normalized.includes('..')) {
      return null
    }
    const abs = path.resolve(resolvedRoot, normalized)
    const rel = toPosixRelative(abs, resolvedRoot)
    if (
      rel.startsWith('..') ||
      path.isAbsolute(rel) ||
      !existsSync(abs) ||
      !statSync(abs).isFile()
    ) {
      return null
    }
    const allLines = readFileSync(abs, 'utf8').split(/\r?\n/)
    return {
      targetFile: rel,
      targetExists: true,
      lineCount: allLines.length,
      excerpt: allLines.slice(0, MAX_TARGET_EXCERPT_LINES).join('\n')
    }
  }

  const direct = tryRepoFile(cleaned)
  if (direct) {
    return direct
  }
  const lower = cleaned.toLowerCase()
  for (const [prefix, guidePath] of COMMAND_TO_GUIDE_HINTS) {
    if (lower.startsWith(prefix)) {
      return (
        tryRepoFile(guidePath) ?? {
          targetFile: guidePath,
          targetExists: false,
          lineCount: null,
          excerpt: ''
        }
      )
    }
  }
  return { targetFile: cleaned || 'unknown', targetExists: false, lineCount: null, excerpt: '' }
}

/**
 * Scan prompt/guide files (read-only) for provenance comments and list pruning
 * candidates citing <2 reports or older than 2 Track B cycles.
 */
export function scanRuleProvenance({
  files = [],
  repoRoot = DEFAULT_REPO_ROOT,
  currentCycle = null,
  referenceDate = null,
  maxCycleAge = 2,
  minReportCount = 2
} = {}) {
  const resolvedRoot = path.resolve(repoRoot)
  const refMs = referenceDate ? Date.parse(referenceDate) : null
  const rules = []

  for (const candidate of [...new Set(files)].toSorted()) {
    const abs = path.isAbsolute(candidate) ? candidate : path.resolve(resolvedRoot, candidate)
    const rel = toPosixRelative(abs, resolvedRoot)
    if (rel.startsWith('..') || !existsSync(abs) || !statSync(abs).isFile()) {
      continue
    }
    readFileSync(abs, 'utf8')
      .split(/\r?\n/)
      .forEach((line, index) => {
        const match = PROVENANCE_LINE_PATTERN.exec(line)
        if (!match) {
          return
        }
        const body = (match[1] ?? match[2] ?? '').trim()
        const reportsMatch = /reports?\s*=\s*([^;]+)/i.exec(body)
        const cycleMatch = /cycle\s*=\s*(\d+)/i.exec(body)
        const reviewedMatch = /reviewed\s*=\s*(\d{4}-\d{2}-\d{2})/i.exec(body)
        const reportIds = (reportsMatch ? reportsMatch[1] : body.split(';')[0])
          .split(/[,\s]+/)
          .map((id) => id.trim())
          .filter((id) => id && !id.includes('='))
        const cycle = cycleMatch ? Number.parseInt(cycleMatch[1], 10) : null
        const reviewed = reviewedMatch ? reviewedMatch[1] : null
        const reasons = []
        if (reportIds.length < minReportCount) {
          reasons.push(`cites ${reportIds.length} report(s) (< ${minReportCount})`)
        }
        if (cycle !== null && currentCycle !== null && Number(currentCycle) - cycle > maxCycleAge) {
          const gap = Number(currentCycle) - cycle
          reasons.push(`cycle ${cycle} is ${gap} cycles behind cycle ${String(currentCycle)}`)
        } else if (reviewed && refMs !== null && Number.isFinite(refMs)) {
          const ageDays = Math.floor((refMs - Date.parse(reviewed)) / 86_400_000)
          if (Number.isFinite(ageDays) && ageDays > maxCycleAge * DEFAULT_CYCLE_DAYS) {
            reasons.push(`reviewed ${reviewed} (${ageDays} days old, > ${maxCycleAge} cycles)`)
          }
        }
        rules.push({
          file: rel,
          line: index + 1,
          ruleExcerpt: line.slice(0, match.index).trim(),
          reportIds,
          cycle,
          reviewed,
          pruneCandidate: reasons.length > 0,
          reasons
        })
      })
  }

  return {
    totalProvenanceRules: rules.length,
    pruningCandidates: rules.filter((entry) => entry.pruneCandidate),
    rules
  }
}

/** Render a human-reviewable Markdown proposal document from a prompt audit payload. */
export function renderPromptAuditMarkdown(proposal) {
  const lines = [
    '# KP-Bench Prompt Audit Proposal (Read-Only)',
    '',
    '> **Mode:** `proposal-only` (`toolFree: true`, `autoApplied: false`). No repository files or prompts were modified.',
    '',
    `- **Generated At:** ${proposal.generatedAt}`,
    `- **Total Friction Reports Reviewed:** ${proposal.summary.totalReports}`,
    `- **Prompt Proposals:** ${proposal.summary.groupedProposals}`,
    `- **Not a Prompt Problem (CLI/Host Issue Stubs):** ${proposal.summary.issueStubCount}`,
    `- **Rule Pruning Candidates:** ${proposal.summary.pruningCandidateCount}`
  ]

  if (proposal.proposals.length > 0) {
    lines.push(
      '',
      '## Prompt Proposal Summary',
      '',
      '| Proposal ID | Severity | Anti-Pattern | Target File | Reports | Report IDs |',
      '| --- | --- | --- | --- | ---: | --- |',
      ...proposal.proposals.map(
        (item) =>
          `| ${item.proposalId} | ${item.severity} | \`${item.antiPatternCategory}\` | \`${item.targetFile}\` | ${item.reportCount} | ${item.reportIds.map((id) => `\`${id}\``).join(', ')} |`
      )
    )
    for (const item of proposal.proposals) {
      lines.push(
        '',
        `### ${item.proposalId}: \`${item.antiPatternCategory}\` on \`${item.targetFile}\``,
        '',
        `- **Recommendation:** ${item.recommendation}`,
        `- **Cited Report IDs:** ${item.reportIds.map((id) => `\`${id}\``).join(', ')}`,
        '',
        '```diff',
        item.proposedDiffSketch,
        '```'
      )
    }
  }

  if (proposal.issueStubs.length > 0) {
    lines.push(
      '',
      '## Not a Prompt Problem — CLI / Host Defect Issue Stubs',
      '',
      '| Issue Stub | Severity | Surface | Cluster | Reports | Title |',
      '| --- | --- | --- | --- | ---: | --- |',
      ...proposal.issueStubs.map(
        (stub) =>
          `| ${stub.issueStubId} | ${stub.severity} | \`${stub.surface}\` | \`${stub.clusterKey}\` | ${stub.reportCount} | ${stub.title} |`
      )
    )
  }

  if (proposal.pruningCandidates.length > 0) {
    lines.push(
      '',
      '## Rule Provenance & Pruning Candidates',
      '',
      '| File | Line | Cited Reports | Origin | Pruning Reason |',
      '| --- | ---: | --- | --- | --- |',
      ...proposal.pruningCandidates.map((cand) => {
        const origin = [
          cand.cycle !== null ? `cycle=${cand.cycle}` : null,
          cand.reviewed ? `reviewed=${cand.reviewed}` : null
        ]
          .filter(Boolean)
          .join(', ')
        return `| \`${cand.file}\` | ${cand.line} | ${cand.reportIds.join(', ') || '(none)'} | ${origin || 'n/a'} | ${cand.reasons.join('; ')} |`
      })
    )
  }

  return `${lines.join('\n')}\n`
}

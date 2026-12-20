import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { compareBenchmarkArtifacts } from '../../../config/scripts/performance/measurement/compare-benchmark-artifacts.mjs'

// Mirrors CACHE_PATHS in src/main/workspaces/cleanup/resource-build-caches.ts.
export const CACHE_PATHS = Object.freeze([
  'native/target',
  'target',
  '.cache',
  'out',
  'node_modules/.cache',
  '.next/cache'
])

export function parseTrackDArgs(argv = process.argv.slice(2)) {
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
  return {
    candidatePath: flags.get('candidate') ? path.resolve(flags.get('candidate')) : null,
    baselinePath: flags.get('baseline') ? path.resolve(flags.get('baseline')) : null,
    beforePath: flags.get('before') ? path.resolve(flags.get('before')) : null,
    afterPath: flags.get('after') ? path.resolve(flags.get('after')) : null,
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE',
    budgetMs: flags.has('budget-ms') ? Number(flags.get('budget-ms')) : null,
    budgetMiB: flags.has('budget-mib') ? Number(flags.get('budget-mib')) : null,
    maxRegressionPct: flags.has('max-regression-pct') ? Number(flags.get('max-regression-pct')) : 15
  }
}

export function readJsonArtifact(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'))
}

export function computeVerifierDirSha256(verifierDir) {
  const entries = []

  function walk(currentDir, relativePrefix) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )
    for (const dirent of dirents) {
      const absolutePath = path.join(currentDir, dirent.name)
      const relativePath = relativePrefix
        ? path.posix.join(relativePrefix, dirent.name)
        : dirent.name
      if (dirent.isDirectory()) {
        walk(absolutePath, relativePath)
      } else if (dirent.isFile()) {
        const content = readFileSync(absolutePath)
        const fileHash = createHash('sha256').update(content).digest('hex')
        entries.push({ path: relativePath, sha256: fileHash, bytes: content.byteLength })
      }
    }
  }

  walk(verifierDir, '')
  const treeHash = createHash('sha256')
  for (const entry of entries) {
    treeHash.update(`${entry.path}\0${entry.sha256}\0${entry.bytes}\n`)
  }
  return treeHash.digest('hex')
}

export function buildVerdict({
  taskId,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE',
  verifierDir,
  checks,
  startedAtMs,
  metrics
}) {
  const verdict = {
    taskId,
    baseRef,
    candidateRef,
    verifierSha: computeVerifierDirSha256(verifierDir),
    pass: checks.length > 0 && checks.every((check) => check.pass),
    checks,
    durationMs: Math.max(0, Date.now() - startedAtMs),
    recordedAt: new Date().toISOString()
  }
  if (metrics && Object.keys(metrics).length > 0) {
    verdict.metrics = metrics
  }
  return verdict
}

export function writeVerdict(verdict, resultsDir) {
  if (!resultsDir) {
    return null
  }
  mkdirSync(resultsDir, { recursive: true })
  const outPath = path.join(resultsDir, 'verdict.json')
  writeFileSync(outPath, `${JSON.stringify(verdict, null, 2)}\n`, 'utf8')
  return outPath
}

/**
 * Compare baseline vs candidate benchmark artifacts using Knotport's
 * compare-benchmark-artifacts.mjs and flag regressions beyond maxRegressionPct.
 */
export function compareAgainstBaseline({
  baselinePath,
  candidatePath,
  title,
  maxRegressionPct = 15,
  higherIsBetter = new Set()
}) {
  const comparison = compareBenchmarkArtifacts({
    baselinePath,
    candidatePath,
    title,
    higherIsBetter
  })
  const checks = comparison.metrics.map((metric) => {
    const regressed =
      metric.status === 'regressed' &&
      (metric.percentDelta === null || Math.abs(metric.percentDelta) > maxRegressionPct)
    return {
      id: `delta:${metric.key}`,
      pass: !regressed,
      detail: `${metric.key}: baseline=${metric.baseline}${metric.unit} candidate=${metric.candidate}${metric.unit} delta=${metric.absoluteDelta}${metric.unit} (${metric.percentDelta === null ? 'n/a' : `${metric.percentDelta}%`}, budget <= ${maxRegressionPct}%)`
    }
  })
  return { comparison, checks }
}

function measureTreeBytes(targetPath) {
  if (!existsSync(targetPath)) {
    return 0
  }
  const stat = lstatSync(targetPath)
  if (stat.isSymbolicLink()) {
    return 0
  }
  if (stat.isFile()) {
    return stat.size
  }
  if (!stat.isDirectory()) {
    return 0
  }
  let total = 0
  for (const dirent of readdirSync(targetPath, { withFileTypes: true })) {
    total += measureTreeBytes(path.join(targetPath, dirent.name))
  }
  return total
}

/**
 * Sum disk footprint across Knotport's build-cache directories under rootDir.
 */
export function measureCacheDirectoryBytes(rootDir, cachePaths = CACHE_PATHS) {
  const byPath = {}
  let totalBytes = 0
  for (const relativePath of cachePaths) {
    const bytes = measureTreeBytes(path.join(rootDir, relativePath))
    byPath[relativePath] = bytes
    totalBytes += bytes
  }
  return {
    totalBytes,
    totalMiB: Number((totalBytes / (1024 * 1024)).toFixed(4)),
    byPath
  }
}

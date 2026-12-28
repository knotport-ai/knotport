// Controls that move their neighbours when pressed, selected or loaded: the ones that exist are counted
// per folder in config/layout-shift-baseline.json, and no count may grow. A folder rather than a file, so
// splitting or renaming a component needs no new allowance.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolvePullRequestDiffBase } from '../../../git/pr-diff-base/git-pull-request-diff-base.mjs'
import {
  diffCounts,
  readTrackedSources,
  totalCount
} from '../../ratchet-baseline/ratchet-baseline.mjs'
import { countPatterns, PATTERNS } from './layout-shift-patterns.mjs'

const SOURCE_ROOT = 'src/renderer/src/'
const BASELINE_PATH = 'config/layout-shift-baseline.json'
const PRUNE_COMMAND = 'pnpm check:layout-shift-ratchet --prune'
const TEST_ONLY =
  /(?:[.-](?:test|spec|fixtures?|stories|d)\.|(?:^|\/)(?:__tests__|__mocks__|fixtures|component-fixtures|test-utils)\/)/

const names = Object.keys(PATTERNS)

/** Sums per-file counts, as `{ pattern: Map(folder, count) }`. */
export function countFolders(files) {
  return Object.fromEntries(
    names.map((name) => {
      const folders = new Map()
      for (const [file, count] of files[name]) {
        const folder = posix.dirname(file)
        folders.set(folder, (folders.get(folder) ?? 0) + count)
      }
      return [name, folders]
    })
  )
}

/** Counts per pattern and file, as `{ pattern: Map(file, count) }`. */
export function collectFiles(root) {
  const sources = readTrackedSources(
    root,
    ['--cached', '--others', '--exclude-standard', '--', SOURCE_ROOT],
    (file) => /\.tsx?$/.test(file) && !TEST_ONLY.test(file)
  )
  const counts = Object.fromEntries(names.map((name) => [name, new Map()]))
  for (const [path, source] of sources) {
    const file = path.slice(SOURCE_ROOT.length)
    for (const [name, count] of Object.entries(countPatterns(file, source))) {
      counts[name].set(file, count)
    }
  }
  return counts
}

export function parseBaseline(text) {
  const stored = JSON.parse(text)
  return Object.fromEntries(
    names.map((name) => [name, new Map(Object.entries(stored[name] ?? {}))])
  )
}

export function formatBaseline(counts) {
  const sorted = names.map((name) => [
    name,
    Object.fromEntries(
      [...counts[name]].filter(([, count]) => count > 0).sort(([a], [b]) => (a < b ? -1 : 1))
    )
  ])
  return `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`
}

/** The baseline with every count lowered to what is left; it never adds or raises one. */
export function pruneBaseline(baseline, current) {
  return Object.fromEntries(
    names.map((name) => [
      name,
      new Map(
        [...baseline[name]].map(([folder, allowed]) => [
          folder,
          Math.min(allowed, current[name].get(folder) ?? 0)
        ])
      )
    ])
  )
}

/** Patterns whose total was raised since the base. A row may still follow its folder to a new path. */
export function raisedPatterns(previous, proposed) {
  return names.filter((name) => totalCount(proposed[name]) > totalCount(previous[name]))
}

function previousBaseline(root) {
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  const requested = process.env.KNOTPORT_CODE_QUALITY_BASE || 'origin/main'
  const mergeBase = git(['merge-base', 'HEAD', requested]).stdout?.trim() || 'HEAD'
  const shown = git(['show', `${resolvePullRequestDiffBase(root, mergeBase)}:${BASELINE_PATH}`])
  // The change that introduces the baseline has none to compare with.
  return shown.status === 0 ? parseBaseline(shown.stdout) : null
}

function check(root, arg) {
  const file = join(root, BASELINE_PATH)
  const files = collectFiles(root)
  const current = countFolders(files)
  if (arg === '--init' && !existsSync(file)) {
    writeFileSync(file, formatBaseline(current))
  }
  const baseline = parseBaseline(readFileSync(file, 'utf8'))
  if (arg === '--prune') {
    writeFileSync(file, formatBaseline(pruneBaseline(baseline, current)))
    return check(root)
  }
  let failed = false
  const previous = previousBaseline(root)
  for (const name of previous ? raisedPatterns(previous, baseline) : []) {
    failed = true
    console.error(`${BASELINE_PATH}: ${name} may only shrink.`)
  }
  for (const name of names) {
    const { label, fix } = PATTERNS[name]
    const { grown, shrunk } = diffCounts(current[name], baseline[name])
    for (const { file: folder, now, allowed } of grown) {
      console.error(`${SOURCE_ROOT}${folder}: ${now} ${label}, baseline allows ${allowed}. ${fix}`)
      for (const [file, count] of files[name]) {
        if (posix.dirname(file) === folder) {
          console.error(`  ${count} in ${posix.basename(file)}`)
        }
      }
    }
    for (const { file: folder, now, allowed } of shrunk) {
      console.error(`${SOURCE_ROOT}${folder}: ${name} is now ${now}, baseline ${allowed}.`)
    }
    if (shrunk.length > 0) {
      console.error(`Keep what you fixed: ${PRUNE_COMMAND}`)
    }
    failed ||= grown.length + shrunk.length > 0
    console.log(`${name}: ${totalCount(current[name])} ${label}.`)
  }
  return failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = check(process.cwd(), process.argv[2])
}

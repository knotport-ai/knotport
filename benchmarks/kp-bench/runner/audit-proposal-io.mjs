/**
 * Shared I/O for the proposal-only audit runners (`prompt-audit.mjs`,
 * `harness-audit.mjs`): the output-path guard that keeps proposals out of
 * tracked code, fenced data blocks for tool-free prompts, proposal artifact
 * writing, and `--flag value` parsing.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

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

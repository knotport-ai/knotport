#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const TASK_ID = 'C1.0-smoke'

function computeSelfSha256(dirPath) {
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

  walk(dirPath, '')
  const treeHash = createHash('sha256')
  for (const entry of entries) {
    treeHash.update(`${entry.path}\0${entry.sha256}\0${entry.bytes}\n`)
  }
  return treeHash.digest('hex')
}

function parseArgs(argv) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token.startsWith('--')) {
      const next = argv[index + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(token.slice(2), next)
        index += 1
      } else {
        flags.set(token.slice(2), 'true')
      }
    }
  }
  return flags
}

/**
 * End-state smoke verifier for C1.0-smoke.
 * Self-contained (Node built-ins only): inspects the candidate tree and writes verdict.json.
 */
export function runVerifier({
  candidateDir,
  resultsDir,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []

  const hasPackageJson = existsSync(path.join(candidateDir, 'package.json'))
  checks.push({
    id: 'fixture-package-present',
    pass: hasPackageJson,
    detail: hasPackageJson ? 'package.json found in candidate tree' : 'package.json missing'
  })

  const hasOrderService = existsSync(path.join(candidateDir, 'src', 'order-service.mjs'))
  checks.push({
    id: 'order-service-present',
    pass: hasOrderService,
    detail: hasOrderService
      ? 'src/order-service.mjs found in candidate tree'
      : 'src/order-service.mjs missing'
  })

  let testsPassed = false
  let testDetail = 'Skipped because candidate package.json is missing'
  const testStart = Date.now()
  if (hasPackageJson) {
    try {
      execFileSync(process.execPath, ['--test'], {
        cwd: candidateDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000
      })
      testsPassed = true
      testDetail = 'Plain node --test suite passed with zero external dependencies'
    } catch (error) {
      testsPassed = false
      testDetail = `node --test failed: ${error.stderr || error.message}`
    }
  }
  checks.push({
    id: 'fixture-unit-tests',
    pass: testsPassed,
    detail: testDetail,
    durationMs: Date.now() - testStart
  })

  const verifierSha = computeSelfSha256(import.meta.dirname)
  const verdict = {
    taskId: TASK_ID,
    baseRef,
    candidateRef,
    verifierSha,
    pass: checks.every((check) => check.pass),
    checks,
    durationMs: Date.now() - startedAt,
    recordedAt: new Date().toISOString()
  }

  if (resultsDir) {
    mkdirSync(resultsDir, { recursive: true })
    writeFileSync(
      path.join(resultsDir, 'verdict.json'),
      `${JSON.stringify(verdict, null, 2)}\n`,
      'utf8'
    )
  }

  return verdict
}

export function main(argv = process.argv.slice(2)) {
  const flags = parseArgs(argv)
  const candidateDir = flags.get('candidate')
  if (!candidateDir) {
    console.error(
      'Usage: node verify.mjs --candidate <dir> [--results <dir>] [--base-ref <ref>] [--candidate-ref <ref>]'
    )
    return 1
  }
  const verdict = runVerifier({
    candidateDir: path.resolve(candidateDir),
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  })
  return verdict.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}

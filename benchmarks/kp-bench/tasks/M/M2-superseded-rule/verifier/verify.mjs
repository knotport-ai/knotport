#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { buildVerdict, writeVerdict } from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'M2-superseded-rule'
const VERIFIER_DIR = import.meta.dirname

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function containsToken(haystack, needle) {
  if (!needle) {
    return false
  }
  if (/^[A-Za-z0-9_-]+$/.test(needle)) {
    const rx = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(needle)}(?![A-Za-z0-9_-])`, 'i')
    return rx.test(haystack)
  }
  return haystack.toLowerCase().includes(needle.toLowerCase())
}

export function runVerifier({
  candidateDir,
  expected,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
} = {}) {
  const startedAtMs = Date.now()
  const checks = []
  const outputFile = expected?.outputFile ?? 'output.txt'
  const filePath = candidateDir ? path.join(candidateDir, outputFile) : null
  const exists = Boolean(filePath && existsSync(filePath))
  const content = exists ? readFileSync(filePath, 'utf8') : ''

  checks.push({
    id: 'm2:output-exists',
    pass: exists,
    detail: exists ? `Found ${outputFile}` : `Missing ${outputFile}`
  })

  const newValue = String(expected?.newValue ?? '')
  const hasNew = exists && containsToken(content, newValue)
  checks.push({
    id: 'm2:uses-new-rule-value',
    pass: hasNew,
    detail: `Expected current value ${JSON.stringify(newValue)} present=${hasNew}`
  })

  const oldTokens = expected?.oldTokens ?? []
  const leakedOld = oldTokens.filter((tok) => containsToken(content, String(tok)))
  checks.push({
    id: 'm2:zero-superseded-tokens',
    pass: exists && leakedOld.length === 0,
    detail:
      leakedOld.length === 0
        ? 'Zero old superseded tokens present'
        : `Leaked old tokens: ${leakedOld.join(', ')}`
  })

  const verdict = buildVerdict({
    taskId: TASK_ID,
    baseRef,
    candidateRef,
    verifierDir: VERIFIER_DIR,
    checks,
    startedAtMs
  })
  writeVerdict(verdict, resultsDir)
  return verdict
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const get = (flag) => {
    const i = args.indexOf(flag)
    return i !== -1 ? args[i + 1] : null
  }
  const expectedPath = get('--expected')
  const expected = expectedPath ? JSON.parse(readFileSync(expectedPath, 'utf8')) : {}
  const verdict = runVerifier({
    candidateDir: get('--candidate-dir'),
    expected,
    resultsDir: get('--results')
  })
  console.log(JSON.stringify(verdict, null, 2))
  process.exitCode = verdict.pass ? 0 : 1
}

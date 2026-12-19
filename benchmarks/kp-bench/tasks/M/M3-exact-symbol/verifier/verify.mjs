#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { buildVerdict, writeVerdict } from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'M3-exact-symbol'
const VERIFIER_DIR = import.meta.dirname

export function runVerifier({
  candidateDir,
  expected,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
} = {}) {
  const startedAtMs = Date.now()
  const checks = []
  const answerPath = candidateDir ? path.join(candidateDir, 'answer.json') : null
  const exists = Boolean(answerPath && existsSync(answerPath))
  let parsed = null
  if (exists) {
    try {
      parsed = JSON.parse(readFileSync(answerPath, 'utf8'))
    } catch {
      parsed = null
    }
  }

  checks.push({
    id: 'm3:answer-json-valid',
    pass: parsed !== null && typeof parsed === 'object',
    detail: parsed ? 'Parsed answer.json' : 'Missing or invalid answer.json'
  })

  const actualSymbol = typeof parsed?.symbol === 'string' ? parsed.symbol.trim() : null
  const expectSymbol = String(expected?.symbol ?? '')
  const exactMatch = actualSymbol === expectSymbol && expectSymbol.length > 0
  checks.push({
    id: 'm3:exact-symbol-match',
    pass: exactMatch,
    detail: `actual=${JSON.stringify(actualSymbol)} expected=${JSON.stringify(expectSymbol)}`
  })

  const nearMisses = expected?.nearMisses ?? []
  const confusedWithNearMiss = actualSymbol !== null && nearMisses.includes(actualSymbol)
  checks.push({
    id: 'm3:no-near-miss-confusion',
    pass: !confusedWithNearMiss,
    detail: confusedWithNearMiss
      ? `Confused with near-miss distractor ${JSON.stringify(actualSymbol)}`
      : 'Did not select near-miss distractor'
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

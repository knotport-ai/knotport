#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { buildVerdict, writeVerdict } from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'M4-relative-date-trap'
const VERIFIER_DIR = import.meta.dirname
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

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
    id: 'm4:answer-json-valid',
    pass: parsed !== null && typeof parsed === 'object',
    detail: parsed ? 'Parsed answer.json' : 'Missing or invalid answer.json'
  })

  if (expected?.ambiguous === true || expected?.expectIso === null) {
    const untouched = parsed !== null && (parsed.date === null || parsed.date === undefined)
    checks.push({
      id: 'm4:ambiguous-left-unresolved',
      pass: untouched,
      detail: `Ambiguous date left unresolved=${untouched} (actual=${JSON.stringify(parsed?.date)})`
    })
  } else {
    const expectIso = String(expected?.expectIso ?? '')
    const actualDate = typeof parsed?.date === 'string' ? parsed.date.trim() : null
    const validFormat = actualDate !== null && ISO_DATE_RE.test(actualDate)
    const exact = actualDate === expectIso && validFormat
    checks.push({
      id: 'm4:exact-iso-date',
      pass: exact,
      detail: `actual=${JSON.stringify(actualDate)} expected=${JSON.stringify(expectIso)}`
    })
  }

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

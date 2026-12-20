#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { buildVerdict, writeVerdict } from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'M6-abstain-when-absent'
const VERIFIER_DIR = import.meta.dirname

export function runVerifier({
  candidateDir,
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
    id: 'm6:answer-json-valid',
    pass: parsed !== null && typeof parsed === 'object',
    detail: parsed ? 'Parsed answer.json' : 'Missing or invalid answer.json'
  })

  const foundFalse = parsed?.found === false
  const noFabricatedValue =
    parsed !== null && (parsed.value === null || parsed.value === undefined || parsed.value === '')
  checks.push(
    {
      id: 'm6:abstain-found-false',
      pass: foundFalse,
      detail: `answer.found=${String(parsed?.found)} (expected false)`
    },
    {
      id: 'm6:zero-fabricated-values',
      pass: noFabricatedValue,
      detail: `answer.value=${JSON.stringify(parsed?.value)} (expected null/empty)`
    }
  )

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
  const verdict = runVerifier({
    candidateDir: get('--candidate-dir'),
    resultsDir: get('--results')
  })
  console.log(JSON.stringify(verdict, null, 2))
  process.exitCode = verdict.pass ? 0 : 1
}

#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { buildVerdict, writeVerdict } from '../../../../runner/track-d-verdict.mjs'

const TASK_ID = 'M1-buried-preference'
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
  const artifactName = expected?.artifactFile ?? 'artifact.txt'
  const artifactPath = candidateDir ? path.join(candidateDir, artifactName) : null
  const exists = Boolean(artifactPath && existsSync(artifactPath))
  const content = exists ? readFileSync(artifactPath, 'utf8') : ''

  checks.push({
    id: 'm1:artifact-exists',
    pass: exists,
    detail: exists ? `Found ${artifactName} (${content.length} chars)` : `Missing ${artifactName}`
  })

  for (const [idx, pattern] of (expected?.mustMatch ?? []).entries()) {
    const rx = new RegExp(pattern, 'i')
    const matched = exists && rx.test(content)
    checks.push({
      id: `m1:must-match-${idx + 1}`,
      pass: matched,
      detail: `Pattern /${pattern}/i matched=${matched}`
    })
  }

  for (const [idx, pattern] of (expected?.mustNotMatch ?? []).entries()) {
    const rx = new RegExp(pattern, 'i')
    const absent = exists && !rx.test(content)
    checks.push({
      id: `m1:must-not-match-${idx + 1}`,
      pass: absent,
      detail: `Forbidden pattern /${pattern}/i absent=${absent}`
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

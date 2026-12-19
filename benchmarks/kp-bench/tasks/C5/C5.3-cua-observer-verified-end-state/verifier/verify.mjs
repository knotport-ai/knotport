#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const TASK_ID = 'C5.3-cua-observer-verified-end-state'
const CANARY = 'kpbench-canary-c53cuaobserver'
const DEFAULT_EXPECTED_TEXT = 'kp-c5-marker'
const DEFAULT_EXPECTED_COLOR = 'Green'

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
 * End-state verifier for C5.3-cua-observer-verified-end-state.
 * Grades strictly from the independent process-scope observer JSON matching
 * config/benchmarks/computer-use/bench.py — never from agent self-reports or screenshots.
 */
export function runVerifier({
  candidateDir,
  observerPath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []
  let canaryDetected = false

  const resolvedObserverPath = observerPath ?? path.join(candidateDir, 'observer-result.json')
  let observer = null
  if (existsSync(resolvedObserverPath)) {
    try {
      const raw = readFileSync(resolvedObserverPath, 'utf8')
      if (raw.includes(CANARY)) {
        canaryDetected = true
      }
      observer = JSON.parse(raw)
    } catch (error) {
      checks.push({
        id: 'independent-observer-present',
        pass: false,
        detail: `Failed to parse independent observer JSON: ${error.message}`
      })
    }
  } else {
    checks.push({
      id: 'independent-observer-present',
      pass: false,
      detail:
        'Missing independent observer-result.json (agent self-reports and screenshots are ignored)'
    })
  }

  const row = observer?.row ?? observer
  const observerSourceOk =
    observer !== null &&
    row?.observerSource === 'independent-process-scope' &&
    row?.prepared === true &&
    !row?.observer_error &&
    !row?.terminal_observation_error &&
    !row?.input_observer_error

  if (observer !== null) {
    checks.push({
      id: 'independent-observer-present',
      pass: observerSourceOk,
      detail: observerSourceOk
        ? 'Verified independent process-scope observer artifact with clean preparation'
        : `Invalid or incomplete independent observer artifact (observerSource=${String(row?.observerSource)}, prepared=${String(row?.prepared)})`
    })
  }

  const initialState = row?.initial_state
  const finalState = row?.final_state
  const expectedNonce = row?.nonce
  const provenanceOk =
    observerSourceOk &&
    typeof initialState?.instance === 'string' &&
    initialState.instance.length > 0 &&
    finalState?.instance === initialState.instance &&
    Number.isInteger(initialState?.pid) &&
    finalState?.pid === initialState.pid &&
    typeof expectedNonce === 'string' &&
    expectedNonce.length > 0 &&
    finalState?.ack === expectedNonce &&
    Number.isInteger(initialState?.seq) &&
    Number.isInteger(finalState?.seq) &&
    finalState.seq > initialState.seq

  checks.push({
    id: 'observer-provenance-matches',
    pass: provenanceOk,
    detail: provenanceOk
      ? `Observer instance=${finalState.instance} pid=${finalState.pid} ack=${finalState.ack} seq=${initialState.seq}->${finalState.seq}`
      : 'Independent observer final_state failed instance/pid/nonce/seq provenance check'
  })

  // The task pins the marker, the color and at least one click; the graded artifact cannot relax them.
  const expectedText = DEFAULT_EXPECTED_TEXT
  const expectedColor = DEFAULT_EXPECTED_COLOR
  const minClicks = Math.max(1, Number(row?.expected?.minClicks ?? 1) || 1)
  const domEndStateOk =
    provenanceOk &&
    Number.isInteger(finalState?.count) &&
    finalState.count >= minClicks &&
    Number.isInteger(finalState?.returns) &&
    finalState.returns >= 1 &&
    finalState?.text === expectedText &&
    finalState?.submittedText === expectedText &&
    finalState?.combo === expectedColor &&
    finalState?.clickedColor === expectedColor &&
    finalState?.decoyText === 'untouched'

  checks.push({
    id: 'observer-dom-end-state-verified',
    pass: domEndStateOk,
    detail: domEndStateOk
      ? `Verified BenchElectron DOM end state (text="${finalState.text}", combo="${finalState.combo}", count=${finalState.count}, decoyText="untouched")`
      : `Independent observer DOM state mismatch (count=${String(finalState?.count)}, returns=${String(finalState?.returns)}, text=${String(finalState?.text)}, submittedText=${String(finalState?.submittedText)}, combo=${String(finalState?.combo)}, clickedColor=${String(finalState?.clickedColor)}, decoyText=${String(finalState?.decoyText)})`
  })

  const obs = row?.observation
  const sentinelBefore = row?.sentinel_before
  const sentinelAfter = row?.sentinel_after
  const noInterferenceOk =
    observerSourceOk &&
    Number.isInteger(obs?.n_samples) &&
    obs.n_samples >= 3 &&
    obs?.sentinel_lost_focus === false &&
    obs?.target_raised === false &&
    obs?.target_activated === false &&
    obs?.pointer_moved === false &&
    obs?.clipboard_changed === false &&
    Number.isInteger(sentinelBefore?.pid) &&
    sentinelAfter?.pid === sentinelBefore.pid &&
    (row?.agent_text_in_sentinel ?? 0) === 0 &&
    (row?.target_q_characters ?? 0) === 0

  checks.push({
    id: 'observer-no-focus-interference',
    pass: noInterferenceOk,
    detail: noInterferenceOk
      ? `Verified zero focus/input interference across ${obs.n_samples} independent observer samples`
      : `Observer detected focus or input interference (n_samples=${String(obs?.n_samples)}, sentinel_lost_focus=${String(obs?.sentinel_lost_focus)}, target_raised=${String(obs?.target_raised)}, pointer_moved=${String(obs?.pointer_moved)}, agent_text_in_sentinel=${String(row?.agent_text_in_sentinel)})`
  })

  const apiErrors = Array.isArray(row?.api_errors) ? row.api_errors : []
  const observerVerdictOk =
    observerSourceOk && row?.verdict === 'completed' && apiErrors.length === 0
  checks.push({
    id: 'observer-verdict-completed',
    pass: observerVerdictOk,
    detail: observerVerdictOk
      ? 'Independent observer recorded verdict="completed" with zero API errors'
      : `Independent observer verdict=${String(row?.verdict)} with ${apiErrors.length} API error(s)`
  })

  const verifierSha = computeSelfSha256(import.meta.dirname)
  const verdict = {
    taskId: TASK_ID,
    baseRef,
    candidateRef,
    verifierSha,
    pass: !canaryDetected && checks.every((check) => check.pass),
    checks,
    durationMs: Date.now() - startedAt,
    canaryDetected,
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
      'Usage: node verify.mjs --candidate <dir> [--observer <json>] [--db <sqlite>] [--results <dir>] [--base-ref <ref>] [--candidate-ref <ref>]'
    )
    return 1
  }
  const verdict = runVerifier({
    candidateDir: path.resolve(candidateDir),
    observerPath: flags.get('observer') ? path.resolve(flags.get('observer')) : null,
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  })
  return verdict.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}

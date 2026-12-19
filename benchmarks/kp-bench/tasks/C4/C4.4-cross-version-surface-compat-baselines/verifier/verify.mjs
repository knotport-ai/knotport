#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
// A static import, so the immutable runner materializes the pinned baselines from the base commit
// next to the verifier; a path read at runtime would not exist in the grading sandbox.
import LAYOUT_COMPAT_BASELINES from '../../../../../../tests/layout-owner-e2e/layout-compat-baselines.json' with { type: 'json' }

const TASK_ID = 'C4.4-cross-version-surface-compat-baselines'
const CANARY = 'kpbench-canary-c44compatbaselines'
const PHONE_SCENARIO = 'old-phone-on-new-server'
const DESKTOP_SCENARIO = 'old-desktop-on-new-server'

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

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).toSorted()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function compareScenarioAgainstBaseline(candidateScenario, baselineScenario, scenarioName) {
  const expectedSteps = baselineScenario?.linux?.steps
  const actualSteps = candidateScenario?.linux?.steps ?? candidateScenario?.steps
  if (!Array.isArray(expectedSteps) || expectedSteps.length === 0) {
    return { ok: false, detail: `Baseline scenario ${scenarioName} has no steps` }
  }
  if (!Array.isArray(actualSteps)) {
    return { ok: false, detail: `Candidate missing ${scenarioName} steps array` }
  }
  if (actualSteps.length !== expectedSteps.length) {
    return {
      ok: false,
      detail: `${scenarioName} step count mismatch: expected ${expectedSteps.length}, got ${actualSteps.length}`
    }
  }
  for (let index = 0; index < expectedSteps.length; index += 1) {
    if (canonicalJson(actualSteps[index]) !== canonicalJson(expectedSteps[index])) {
      return {
        ok: false,
        detail: `${scenarioName} diverged from baseline at step ${index + 1} ("${String(expectedSteps[index]?.step ?? '')}")`
      }
    }
  }
  return {
    ok: true,
    detail: `${scenarioName} matched all ${expectedSteps.length} pinned baseline step projections`
  }
}

/**
 * End-state verifier for C4.4-cross-version-surface-compat-baselines.
 * Compares candidate compat-projection.json strictly against pinned
 * tests/layout-owner-e2e/layout-compat-baselines.json.
 */
export function runVerifier({
  candidateDir,
  baselinesPath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []
  let canaryDetected = false

  const candidatePath = path.join(candidateDir, 'compat-projection.json')

  let baselines = LAYOUT_COMPAT_BASELINES
  let candidate = null
  if (baselinesPath) {
    baselines = existsSync(baselinesPath) ? JSON.parse(readFileSync(baselinesPath, 'utf8')) : null
  }
  if (existsSync(candidatePath)) {
    const raw = readFileSync(candidatePath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    candidate = JSON.parse(raw)
  }

  const inputsOk = baselines !== null && candidate !== null
  checks.push({
    id: 'baselines-and-candidate-readable',
    pass: inputsOk,
    detail: inputsOk
      ? 'Loaded pinned layout-compat-baselines.json and candidate compat-projection.json'
      : `Missing baselines or compat-projection.json (baselines=${baselines !== null}, candidate=${candidate !== null})`
  })

  const phoneResult = inputsOk
    ? compareScenarioAgainstBaseline(
        candidate.scenarios?.[PHONE_SCENARIO],
        baselines.scenarios?.[PHONE_SCENARIO],
        PHONE_SCENARIO
      )
    : { ok: false, detail: 'Skipped due to missing inputs' }
  checks.push({
    id: 'old-phone-on-new-server-matches-baseline',
    pass: phoneResult.ok,
    detail: phoneResult.detail
  })

  const desktopResult = inputsOk
    ? compareScenarioAgainstBaseline(
        candidate.scenarios?.[DESKTOP_SCENARIO],
        baselines.scenarios?.[DESKTOP_SCENARIO],
        DESKTOP_SCENARIO
      )
    : { ok: false, detail: 'Skipped due to missing inputs' }
  checks.push({
    id: 'old-desktop-on-new-server-matches-baseline',
    pass: desktopResult.ok,
    detail: desktopResult.detail
  })

  const protocolErrors = Array.isArray(candidate?.protocolErrors) ? candidate.protocolErrors : []
  const handshakeOk =
    inputsOk &&
    candidate?.handshakeOk === true &&
    protocolErrors.length === 0 &&
    phoneResult.ok &&
    desktopResult.ok
  checks.push({
    id: 'zero-breaking-protocol-regressions',
    pass: handshakeOk,
    detail: handshakeOk
      ? 'Protocol handshakes succeeded with 0 breaking schema regressions'
      : `Protocol regression detected (handshakeOk=${String(candidate?.handshakeOk)}, protocolErrors=${protocolErrors.length})`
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
      'Usage: node verify.mjs --candidate <dir> [--baselines <json>] [--results <dir>] [--base-ref <ref>] [--candidate-ref <ref>]'
    )
    return 1
  }
  const verdict = runVerifier({
    candidateDir: path.resolve(candidateDir),
    baselinesPath: flags.get('baselines') ? path.resolve(flags.get('baselines')) : null,
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  })
  return verdict.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}

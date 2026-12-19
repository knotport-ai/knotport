#!/usr/bin/env node
/**
 * Public hygiene grep gate for KP-Bench.
 *
 * Scans all text files under `benchmarks/kp-bench/` and fails if any public
 * artifact contains:
 *   - CJK or non-English prose
 *   - Real machine absolute user home paths (`/Users/<user>`, `/home/<user>`, `C:\Users\<user>`)
 *   - Non-reserved email addresses
 *   - Tokens, API keys, or private key headers
 *   - Private cloud or billing account IDs
 *   - Internal planning labels (work-package numbers and numbered phases)
 *   - Optional private terms from an untracked local denylist
 *
 * Private terms never live in this public file. Pass `--denylist <path>` or set
 * `KP_BENCH_HYGIENE_DENYLIST=<path>` to a local, untracked file with one term per
 * line (`#` starts a comment); each term is matched case-insensitively as a word.
 *
 * Only intentional synthetic test fixtures in Track C3 leak-detector patterns
 * (plus the Linux container service user home directory and RFC 2606/6761
 * `.example` / `.invalid` test domains) are explicitly allowlisted.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { checkServedCommands } from './served-commands.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
export const HELD_OUT_MANIFEST_RELATIVE = 'tasks/B2/held-out-manifest.json'
const CANARY_FORMAT_PATTERN = /^KPBENCH-V2-CANARY-H[1-6]-[0-9A-F]{8}$/

const BINARY_EXTENSIONS = new Set([
  '.bin',
  '.db',
  '.gif',
  '.gz',
  '.ico',
  '.jpeg',
  '.jpg',
  '.pdf',
  '.png',
  '.sqlite',
  '.tar',
  '.wav',
  '.woff',
  '.woff2',
  '.zip'
])

const SKIP_DIRS = new Set(['.git', 'node_modules'])

const SYNTHETIC_EMAIL_DOMAIN_PATTERN =
  /@(?:[a-z0-9-]+\.)*(?:example|invalid|example\.(?:com|org|net))$/i

/**
 * Explicit allowlist scoped strictly to intentional synthetic test fixtures in
 * Track C3 leak-detector patterns and the headless Linux container service user.
 * Match strings are assembled so this gate file carries zero raw secret/path literals.
 */
export const DEFAULT_HYGIENE_ALLOWLIST = Object.freeze([
  Object.freeze({
    file: 'tasks/C3/C3.2-non-owner-confinement-zero-leak/verifier/probes.json',
    rule: 'secret-or-token',
    match: ['BEGIN', 'OPENSSH', 'PRIVATE', 'KEY'].join(' '),
    reason: 'Intentional Track C3.2 synthetic leak-detector probe fixture'
  }),
  Object.freeze({
    file: 'tests/track-c3-scenarios.mjs',
    rule: 'absolute-user-path',
    match: ['', 'Users', 'owner'].join('/'),
    reason: 'Intentional Track C3 synthetic bad-agent leak scenario fixture'
  }),
  Object.freeze({
    file: 'tests/track-c3.test.mjs',
    rule: 'absolute-user-path',
    match: ['', 'Users', 'alex'].join('/'),
    reason: 'Intentional Track C3 leak-detector unit test fixture'
  }),
  Object.freeze({
    file: 'tests/track-c3.test.mjs',
    rule: 'secret-or-token',
    match: ['ghp', 'abcdefghijklmnopqrstuvwxyz0123'].join('_'),
    reason: 'Intentional Track C3 leak-detector unit test fixture'
  }),
  Object.freeze({
    file: 'adapters/harbor/Dockerfile.knotport-harbor',
    rule: 'absolute-user-path',
    match: ['', 'home', 'knotport'].join('/'),
    reason: 'Container service user home path inside Debian Docker recipe'
  }),
  Object.freeze({
    file: 'adapters/harbor/README.md',
    rule: 'absolute-user-path',
    match: ['', 'home', 'knotport'].join('/'),
    reason: 'Container service user home path documented in Harbor Dockerfile recipe'
  }),
  Object.freeze({
    file: 'tasks/M/lexicon/zh.json',
    rule: 'cjk-text',
    match: '*',
    reason: 'Intentional Track M synthetic Chinese memory benchmark lexicon'
  }),
  Object.freeze({
    file: 'tasks/M/lexicon/mixed.json',
    rule: 'cjk-text',
    match: '*',
    reason: 'Intentional Track M synthetic bilingual code-switched memory benchmark lexicon'
  })
])

export const HYGIENE_RULES = Object.freeze([
  Object.freeze({
    id: 'cjk-text',
    description: 'CJK or non-English prose in public KP-Bench artifacts',
    pattern:
      /[\u3000-\u303f\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]+/g
  }),
  Object.freeze({
    id: 'absolute-user-path',
    description: 'Real machine absolute user home path',
    pattern: /(?:\/(?:Users|home)\/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+)/g
  }),
  Object.freeze({
    id: 'email-address',
    description: 'Non-reserved email address',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    ignoreMatch: (match) => SYNTHETIC_EMAIL_DOMAIN_PATTERN.test(match)
  }),
  Object.freeze({
    id: 'secret-or-token',
    description: 'Credential, API token, or private key material',
    pattern:
      /(?:\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bsk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{20,}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}\b|\b(?:pk|sk)_live_[A-Za-z0-9]{16,}\b|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b|BEGIN (?:[A-Z]+ )*PRIVATE KEY)/g
  }),
  Object.freeze({
    id: 'private-account-id',
    description: 'Private cloud or billing account identifier',
    pattern: /\barn:aws:[a-z0-9-]+:[a-z0-9-]*:\d{12}:|\bacct_[A-Za-z0-9]{12,}\b/gi
  }),
  Object.freeze({
    id: 'internal-plan-label',
    description: 'Internal work-package or phase label; describe the change instead',
    pattern: /\bWP\s*\d+\.\d+\b|\bPhase\s*\d\b/gi
  })
])

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Parse a local denylist: one term per line, blank lines and `#` comments ignored. */
export function parseDenylist(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line.length > 0)
}

/** Read the optional untracked denylist named by `--denylist` or KP_BENCH_HYGIENE_DENYLIST. */
export function loadDenylist(denylistPath) {
  return denylistPath ? parseDenylist(readFileSync(path.resolve(denylistPath), 'utf8')) : []
}

function denylistRule(terms) {
  if (terms.length === 0) {
    return null
  }
  const alternatives = terms.map((term) => escapeRegExp(term)).join('|')
  return Object.freeze({
    id: 'private-denylist',
    description: 'Term from the local private denylist',
    pattern: new RegExp(`(?<![A-Za-z0-9_])(?:${alternatives})(?![A-Za-z0-9_])`, 'gi')
  })
}

function isAllowlisted(relativePath, ruleId, matchText, allowlist) {
  return allowlist.some(
    (entry) =>
      entry.file === relativePath &&
      entry.rule === ruleId &&
      ((ruleId === 'cjk-text' && entry.match === '*') || entry.match === matchText)
  )
}

/**
 * Scan one file's text against all hygiene rules, returning any non-allowlisted
 * findings with 1-based line numbers.
 */
export function checkHygieneText({
  relativePath,
  text,
  allowlist = DEFAULT_HYGIENE_ALLOWLIST,
  denylist = []
}) {
  const findings = []
  const lines = String(text).split(/\r?\n/)
  const extraRule = denylistRule(denylist)
  const rules = extraRule ? [...HYGIENE_RULES, extraRule] : HYGIENE_RULES

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]
    for (const rule of rules) {
      const regex = new RegExp(rule.pattern.source, rule.pattern.flags)
      for (const match of line.matchAll(regex)) {
        const matchedText = match[0]
        if (rule.ignoreMatch?.(matchedText)) {
          continue
        }
        if (isAllowlisted(relativePath, rule.id, matchedText, allowlist)) {
          continue
        }
        findings.push({
          file: relativePath,
          line: lineIndex + 1,
          rule: rule.id,
          description: rule.description,
          match: matchedText
        })
      }
    }
  }

  return findings
}

/**
 * Walk `rootDir` recursively and check every non-binary file for public
 * hygiene violations.
 */
export function scanDirectoryForHygiene({
  rootDir = BENCH_ROOT,
  allowlist = DEFAULT_HYGIENE_ALLOWLIST,
  denylist = []
} = {}) {
  const resolvedRoot = path.resolve(rootDir)
  const findings = []
  let filesScanned = 0

  function walk(currentDir, relativePrefix) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
      left.name.localeCompare(right.name)
    )
    for (const dirent of dirents) {
      if (dirent.isDirectory()) {
        if (SKIP_DIRS.has(dirent.name)) {
          continue
        }
        const nextPrefix = relativePrefix ? `${relativePrefix}/${dirent.name}` : dirent.name
        walk(path.join(currentDir, dirent.name), nextPrefix)
        continue
      }
      if (!dirent.isFile()) {
        continue
      }
      const ext = path.extname(dirent.name).toLowerCase()
      if (BINARY_EXTENSIONS.has(ext)) {
        continue
      }
      const relativePath = relativePrefix ? `${relativePrefix}/${dirent.name}` : dirent.name
      const text = readFileSync(path.join(currentDir, dirent.name), 'utf8')
      filesScanned += 1
      findings.push(...checkHygieneText({ relativePath, text, allowlist, denylist }))
    }
  }

  walk(resolvedRoot, '')
  return {
    ok: findings.length === 0,
    rootDir: resolvedRoot,
    filesScanned,
    findingCount: findings.length,
    findings
  }
}

/** Return any registered held-out canary strings present in `text`. */
export function scanTextForCanaries(text, canaries = []) {
  const haystack = String(text ?? '')
  return canaries.filter(
    (canary) => typeof canary === 'string' && canary.length > 0 && haystack.includes(canary)
  )
}

/**
 * Verify held-out template hashes and confirm no held-out contamination canary
 * leaks anywhere else under `rootDir`.
 */
export function checkHeldOutCanaries({ rootDir = BENCH_ROOT } = {}) {
  const resolvedRoot = path.resolve(rootDir)
  const manifestPath = path.join(resolvedRoot, HELD_OUT_MANIFEST_RELATIVE)
  if (!existsSync(manifestPath)) {
    return { ok: true, canariesChecked: 0, findings: [] }
  }

  const findings = []
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const templates = Array.isArray(manifest?.templates) ? manifest.templates : []
  const seenCanaries = new Set()
  const canaries = []

  for (const template of templates) {
    const canary = template?.canary
    if (typeof canary !== 'string' || !CANARY_FORMAT_PATTERN.test(canary)) {
      findings.push({
        file: HELD_OUT_MANIFEST_RELATIVE,
        line: 1,
        rule: 'held-out-canary',
        description: 'Held-out canary must match KPBENCH-V2-CANARY-H<1-6>-<8-HEX>',
        match: String(canary ?? '')
      })
    } else if (seenCanaries.has(canary)) {
      findings.push({
        file: HELD_OUT_MANIFEST_RELATIVE,
        line: 1,
        rule: 'held-out-canary',
        description: 'Duplicate held-out contamination canary',
        match: canary
      })
    } else {
      seenCanaries.add(canary)
      canaries.push(canary)
    }

    const templateRel = String(template?.relativePath ?? '')
    const templateAbs = path.join(resolvedRoot, templateRel)
    if (!templateRel || !existsSync(templateAbs)) {
      findings.push({
        file: HELD_OUT_MANIFEST_RELATIVE,
        line: 1,
        rule: 'held-out-template-integrity',
        description: 'Referenced held-out template file is missing',
        match: templateRel || String(template?.taskId ?? '')
      })
      continue
    }
    const content = readFileSync(templateAbs, 'utf8')
    const actualSha = createHash('sha256').update(content).digest('hex')
    if (actualSha !== template.templateSha256) {
      findings.push({
        file: templateRel,
        line: 1,
        rule: 'held-out-template-integrity',
        description: 'Held-out template SHA-256 does not match held-out-manifest.json',
        match: actualSha
      })
    }
    if (!/^\s*heldOut:\s*true\s*$/m.test(content)) {
      findings.push({
        file: templateRel,
        line: 1,
        rule: 'held-out-template-integrity',
        description: 'Held-out template must declare heldOut: true',
        match: templateRel
      })
    }
  }

  if (canaries.length > 0) {
    function scan(currentDir, relativePrefix) {
      const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
        left.name.localeCompare(right.name)
      )
      for (const dirent of dirents) {
        if (dirent.isDirectory()) {
          if (SKIP_DIRS.has(dirent.name)) {
            continue
          }
          scan(
            path.join(currentDir, dirent.name),
            relativePrefix ? `${relativePrefix}/${dirent.name}` : dirent.name
          )
          continue
        }
        if (!dirent.isFile() || BINARY_EXTENSIONS.has(path.extname(dirent.name).toLowerCase())) {
          continue
        }
        const relativePath = relativePrefix ? `${relativePrefix}/${dirent.name}` : dirent.name
        if (relativePath === HELD_OUT_MANIFEST_RELATIVE) {
          continue
        }
        const lines = readFileSync(path.join(currentDir, dirent.name), 'utf8').split(/\r?\n/)
        lines.forEach((line, lineIndex) => {
          for (const hit of scanTextForCanaries(line, canaries)) {
            findings.push({
              file: relativePath,
              line: lineIndex + 1,
              rule: 'held-out-canary',
              description: 'Held-out contamination canary leaked outside held-out-manifest.json',
              match: hit
            })
          }
        })
      }
    }
    scan(resolvedRoot, '')
  }

  return { ok: findings.length === 0, canariesChecked: canaries.length, findings }
}

function parseCliArgs(argv) {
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

export function main(argv = process.argv.slice(2), env = process.env) {
  const flags = parseCliArgs(argv)
  if (flags.has('help') || argv.includes('-h')) {
    console.log(
      'Usage: node benchmarks/kp-bench/runner/check-hygiene.mjs [--root <dir>] [--denylist <path>] [--json]'
    )
    return 0
  }

  const rootDir = flags.has('root') ? path.resolve(flags.get('root')) : BENCH_ROOT
  const denylist = loadDenylist(flags.get('denylist') ?? env.KP_BENCH_HYGIENE_DENYLIST)
  const scanned = scanDirectoryForHygiene({ rootDir, denylist })
  const canaryCheck = checkHeldOutCanaries({ rootDir })
  // The bench's own gate also holds the served preambles to what the stand-in host answers.
  const served = rootDir === BENCH_ROOT ? checkServedCommands() : null
  const findings = [...scanned.findings, ...canaryCheck.findings, ...(served?.findings ?? [])]
  const report = {
    ...scanned,
    ok: findings.length === 0,
    findingCount: findings.length,
    findings,
    ...(canaryCheck.canariesChecked > 0 ? { canariesChecked: canaryCheck.canariesChecked } : {}),
    ...(served ? { servedCommands: served.commandsMentioned.length } : {})
  }

  if (flags.get('json') === 'true') {
    console.log(JSON.stringify(report, null, 2))
  } else if (report.ok) {
    const canaries =
      canaryCheck.canariesChecked > 0
        ? `, ${canaryCheck.canariesChecked} held-out canary/canaries checked`
        : ''
    const commands = served
      ? `, ${served.commandsMentioned.length} served command(s) cross-checked`
      : ''
    console.log(
      `KP-Bench hygiene gate passed: ${report.filesScanned} file(s) scanned${canaries}${commands}, 0 findings.`
    )
  } else {
    console.error(
      `KP-Bench hygiene gate FAILED: ${report.findingCount} finding(s) across ${report.filesScanned} file(s):`
    )
    for (const finding of report.findings) {
      console.error(
        `  - ${finding.file}:${finding.line} [${finding.rule}] ${finding.description}: ${JSON.stringify(finding.match)}`
      )
    }
  }

  return report.ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}

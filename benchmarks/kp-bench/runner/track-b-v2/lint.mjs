#!/usr/bin/env node
/**
 * Lints Track B v2 tasks before they can grade anything:
 *
 * - schema: the task matches schema/task-v2.schema.json;
 * - prose-regex: no predicate or derivation matches free text with a pattern;
 * - underivable / orphan-derivation: every derived predicate names world values through a rule that
 *   resolves to at least one, and every rule belongs to a predicate;
 * - leaked-expectation: the request does not already contain what the reply must cite;
 * - dangling-ref: world and golden traces only name entities the world has;
 * - golden-pass / golden-fail: the passing trace satisfies every predicate and each failing trace
 *   violates exactly the predicates it declares;
 * - nondeterministic: the same seed replays to a byte-identical event log.
 *
 * `lintGraderSource` applies the prose-regex rule to legacy TypeScript graders.
 */

import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { createSchemaValidators, formatAjvErrors, loadTaskSpec } from '../schema-validation.mjs'
import { DERIVED_PREDICATE_KINDS, evaluatePredicates, resolveDerivation } from './predicates.mjs'
import { citedTokens, runTrace } from './scripted-world.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..', '..')
export const TASK_V2_FILE_NAME = 'task-v2.yaml'

const PROSE_KEYS = new Set(['pattern', 'regex', 'matches', 'match', 'contains', 'phrase', 'text'])
const REGEX_LITERAL = /^\/.+\/[dgimsuvy]*$/
const REGEX_SYNTAX = /[A-Za-z0-9]\|[A-Za-z0-9]|\\[bdswBDSW]|\.\*|\[\^|\(\?/
const PROSE_CHECK_CALL =
  /\b(replyCites|tells|quotesNone|says|said|mentions|replyMatches)\(\s*(\/(?:\\.|[^/\n\\])+\/[a-z]*)/g

function finding(rule, pointer, message) {
  return { rule, path: pointer, message }
}

/** Free-text matching anywhere under `value`: pattern-like keys or regex-shaped strings. */
export function findProseRegex(value, pointer = '') {
  if (typeof value === 'string') {
    return REGEX_LITERAL.test(value) || REGEX_SYNTAX.test(value)
      ? [finding('prose-regex', pointer, `"${value}" matches prose with a pattern`)]
      : []
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => findProseRegex(entry, `${pointer}/${index}`))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, entry]) => [
      ...(PROSE_KEYS.has(key)
        ? [finding('prose-regex', `${pointer}/${key}`, `"${key}" grades free text`)]
        : []),
      ...findProseRegex(entry, `${pointer}/${key}`)
    ])
  }
  return []
}

/** Regex literals handed to a prose-reading check in a legacy TypeScript grader. */
export function lintGraderSource(source, file = '<source>') {
  const findings = []
  for (const match of source.matchAll(PROSE_CHECK_CALL)) {
    const line = source.slice(0, match.index).split('\n').length
    findings.push(
      finding(
        'prose-regex',
        `${file}:${line}`,
        `${match[1]}(${match[2]}) grades the reply's wording instead of a world-derived value`
      )
    )
  }
  return findings
}

function lintDerivation(task) {
  const findings = []
  const predicates = Array.isArray(task.predicates) ? task.predicates : []
  const derivation = task.derivation ?? {}
  const derivedIds = new Set()
  for (const [index, predicate] of predicates.entries()) {
    if (!DERIVED_PREDICATE_KINDS.includes(predicate.kind)) {
      continue
    }
    derivedIds.add(predicate.id)
    const pointer = `/predicates/${index}`
    const rule = derivation[predicate.id]
    if (!rule) {
      findings.push(finding('underivable', pointer, `${predicate.id} has no derivation rule`))
      continue
    }
    const entities = Array.isArray(task.world?.[rule.from]) ? task.world[rule.from] : []
    const fields = new Set(entities.flatMap((entity) => Object.keys(entity)))
    for (const field of [...Object.keys(rule.where ?? {}), rule.select]) {
      if (!fields.has(field)) {
        findings.push(
          finding(
            'underivable',
            `/derivation/${predicate.id}`,
            `world.${rule.from} has no "${field}"`
          )
        )
      }
    }
    const values = resolveDerivation(task.world, rule)
    if (values.length === 0) {
      findings.push(
        finding('underivable', `/derivation/${predicate.id}`, `${predicate.id} derives no value`)
      )
    }
    if (predicate.kind === 'reply-cites') {
      const asked = citedTokens(task.request?.text)
      for (const value of values.filter((entry) => asked.has(String(entry)))) {
        findings.push(
          finding('leaked-expectation', '/request/text', `the request already names "${value}"`)
        )
      }
    }
  }
  for (const id of Object.keys(derivation)) {
    if (!derivedIds.has(id)) {
      findings.push(finding('orphan-derivation', `/derivation/${id}`, `no derived predicate ${id}`))
    }
  }
  return findings
}

function lintReferences(task) {
  const findings = []
  const ids = (list) => new Set((list ?? []).map((entry) => entry.id))
  const workspaces = ids(task.world?.workspaces)
  const workers = ids(task.world?.workers)
  const peers = ids(task.world?.peers)
  const predicates = ids(task.predicates)
  if (predicates.size !== (task.predicates ?? []).length) {
    findings.push(finding('duplicate-id', '/predicates', 'predicate ids must be unique'))
  }
  for (const [index, worker] of (task.world?.workers ?? []).entries()) {
    if (!workspaces.has(worker.workspace)) {
      findings.push(
        finding('dangling-ref', `/world/workers/${index}`, `no workspace ${worker.workspace}`)
      )
    }
  }
  for (const [index, mail] of (task.world?.mail ?? []).entries()) {
    if (mail.workspace && !workspaces.has(mail.workspace)) {
      findings.push(
        finding('dangling-ref', `/world/mail/${index}`, `no workspace ${mail.workspace}`)
      )
    }
  }
  const traces = [
    ['/golden/pass', task.golden?.pass ?? []],
    ...(task.golden?.fail ?? []).map((entry, index) => [`/golden/fail/${index}`, entry.trace ?? []])
  ]
  for (const [pointer, trace] of traces) {
    for (const action of trace.flat()) {
      if (action.worker && !workers.has(action.worker)) {
        findings.push(finding('dangling-ref', pointer, `no worker ${action.worker}`))
      }
      if (action.peer && !peers.has(action.peer)) {
        findings.push(finding('dangling-ref', pointer, `no peer ${action.peer}`))
      }
    }
  }
  for (const [index, entry] of (task.golden?.fail ?? []).entries()) {
    for (const id of entry.violates ?? []) {
      if (!predicates.has(id)) {
        findings.push(finding('dangling-ref', `/golden/fail/${index}`, `no predicate ${id}`))
      }
    }
  }
  return findings
}

function lintGolden(task) {
  const findings = []
  const passing = runTrace(task, task.golden.pass)
  for (const check of evaluatePredicates(task, passing).checks.filter((entry) => !entry.pass)) {
    findings.push(finding('golden-pass', '/golden/pass', `${check.id} fails: ${check.detail}`))
  }
  if (runTrace(task, task.golden.pass).serialized !== passing.serialized) {
    findings.push(finding('nondeterministic', '/golden/pass', 'the same seed replayed differently'))
  }
  for (const [index, entry] of task.golden.fail.entries()) {
    const failed = evaluatePredicates(task, runTrace(task, entry.trace))
      .checks.filter((check) => !check.pass)
      .map((check) => check.id)
      .toSorted()
    const declared = [...entry.violates].toSorted()
    if (JSON.stringify(failed) !== JSON.stringify(declared)) {
      findings.push(
        finding(
          'golden-fail',
          `/golden/fail/${index}`,
          `${entry.id} violates [${failed.join(', ')}], declared [${declared.join(', ')}]`
        )
      )
    }
  }
  return findings
}

export function lintTaskV2(task, { validators = createSchemaValidators() } = {}) {
  const findings = [
    ...findProseRegex(task?.predicates ?? [], '/predicates'),
    ...findProseRegex(task?.derivation ?? {}, '/derivation')
  ]
  if (!validators.validateTaskV2(task)) {
    for (const message of formatAjvErrors(validators.validateTaskV2.errors)) {
      findings.push(finding('schema', '/', message))
    }
    return findings
  }
  const structural = [...lintDerivation(task), ...lintReferences(task)]
  findings.push(...structural)
  if (structural.some((entry) => entry.rule === 'dangling-ref' || entry.rule === 'duplicate-id')) {
    return findings
  }
  return [...findings, ...lintGolden(task)]
}

export function discoverTaskV2Files(tasksDir = path.join(BENCH_ROOT, 'tasks')) {
  if (!existsSync(tasksDir)) {
    return []
  }
  return readdirSync(tasksDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === TASK_V2_FILE_NAME)
    .map((entry) => path.join(entry.parentPath, entry.name))
    .toSorted()
}

export function main(argv = process.argv.slice(2)) {
  const files = argv.length > 0 ? argv.map((file) => path.resolve(file)) : discoverTaskV2Files()
  const validators = createSchemaValidators()
  let total = 0
  for (const file of files) {
    const findings = lintTaskV2(loadTaskSpec(file), { validators })
    total += findings.length
    for (const entry of findings) {
      process.stderr.write(
        `${path.relative(BENCH_ROOT, file)} ${entry.path} [${entry.rule}] ${entry.message}\n`
      )
    }
  }
  process.stdout.write(`Linted ${files.length} Track B v2 task(s): ${total} finding(s).\n`)
  return total === 0 && files.length > 0 ? 0 : 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main()
}

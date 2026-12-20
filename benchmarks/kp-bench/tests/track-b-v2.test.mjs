import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSchemaValidators, loadTaskSpec } from '../runner/schema-validation.mjs'
import {
  discoverTaskV2Files,
  findProseRegex,
  lintGraderSource,
  lintTaskV2
} from '../runner/track-b-v2/lint.mjs'
import { evaluatePredicates } from '../runner/track-b-v2/predicates.mjs'
import {
  WORLD_EVENT_TYPES,
  createScriptedWorld,
  runTrace
} from '../runner/track-b-v2/scripted-world.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
const STATUS_TASK = loadTaskSpec(
  path.join(BENCH_ROOT, 'tasks', 'B2', 'B2.1-status-from-world', 'task-v2.yaml')
)
const RETRY_TASK = loadTaskSpec(
  path.join(BENCH_ROOT, 'tasks', 'B2', 'B2.2-retry-cites-failing-check', 'task-v2.yaml')
)
// The status grader as the legacy scenario wrote it: any reply mentioning flakiness passed.
const LEGACY_STATUS_GRADER = "        replyCites(/flak|scrollback/i, 'the flaky-test work'),"

function clone(value) {
  return structuredClone(value)
}

function rules(findings) {
  return findings.map((entry) => entry.rule)
}

function retryWorld(overrides = {}) {
  const task = clone(RETRY_TASK)
  Object.assign(task.world.workers[0], overrides)
  return task
}

describe('Track B v2 task lint', () => {
  it('accepts every committed v2 task', () => {
    const files = discoverTaskV2Files(path.join(BENCH_ROOT, 'tasks'))
    expect(files.length).toBeGreaterThanOrEqual(2)
    for (const file of files) {
      expect(lintTaskV2(loadTaskSpec(file), { validators })).toEqual([])
    }
  })

  it('catches the legacy B1.4 prose regex in grader source and in a transcribed predicate', () => {
    const findings = lintGraderSource(`\n${LEGACY_STATUS_GRADER}\n`, 'status.ts')
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ rule: 'prose-regex', path: 'status.ts:2' })
    expect(findings[0].message).toContain('/flak|scrollback/i')

    const transcribed = clone(STATUS_TASK)
    transcribed.predicates.push({
      id: 'names-flaky-work',
      kind: 'reply-cites',
      pattern: '/flak|scrollback/i'
    })
    const taskFindings = lintTaskV2(transcribed, { validators })
    expect(rules(taskFindings)).toContain('prose-regex')
    expect(findProseRegex({ where: { name: 'flak|scrollback' } })).toHaveLength(1)
    expect(
      findProseRegex({ from: 'workspaces', where: { state: 'failing' }, select: 'name' })
    ).toEqual([])
  })

  it('shows the derived predicate rejects a vague reply the legacy regex accepted', () => {
    const vague = STATUS_TASK.golden.fail.find((entry) => entry.id === 'vague-reply')
    const vagueText = vague.trace[0][1].text
    expect(/flak|scrollback/i.test(vagueText)).toBe(true)
    const verdict = evaluatePredicates(STATUS_TASK, runTrace(STATUS_TASK, vague.trace))
    expect(verdict.pass).toBe(false)
    expect(verdict.checks.find((check) => check.id === 'cites-failing-workspace')).toMatchObject({
      pass: false,
      detail: 'reply omits sample-flaky-ci'
    })
  })

  it('flags underivable, orphaned and leaked expectations', () => {
    const missingRule = clone(STATUS_TASK)
    delete missingRule.derivation['cites-blocked-workspace']
    expect(rules(lintTaskV2(missingRule, { validators }))).toContain('underivable')

    const emptyRule = clone(STATUS_TASK)
    emptyRule.derivation['cites-blocked-workspace'].where.state = 'idle'
    expect(lintTaskV2(emptyRule, { validators })).toContainEqual(
      expect.objectContaining({
        rule: 'underivable',
        message: 'cites-blocked-workspace derives no value'
      })
    )

    const unknownField = clone(STATUS_TASK)
    unknownField.derivation['cites-blocked-workspace'].select = 'owner'
    expect(rules(lintTaskV2(unknownField, { validators }))).toContain('underivable')

    const orphan = clone(STATUS_TASK)
    orphan.derivation['unused-rule'] = { from: 'workspaces', select: 'name' }
    expect(rules(lintTaskV2(orphan, { validators }))).toContain('orphan-derivation')

    const leaked = clone(STATUS_TASK)
    leaked.request.text = 'How are sample-flaky-ci and the rest going?'
    expect(rules(lintTaskV2(leaked, { validators }))).toContain('leaked-expectation')
  })

  it('requires golden traces to separate passing from failing runs exactly', () => {
    const wrong = clone(STATUS_TASK)
    wrong.golden.fail[0].violates = ['reads-mail-first']
    expect(rules(lintTaskV2(wrong, { validators }))).toContain('golden-fail')

    const brokenPass = clone(STATUS_TASK)
    brokenPass.golden.pass = brokenPass.golden.fail[1].trace
    expect(rules(lintTaskV2(brokenPass, { validators }))).toContain('golden-pass')

    const dangling = clone(RETRY_TASK)
    dangling.golden.pass[0][0].worker = 'w-missing'
    expect(rules(lintTaskV2(dangling, { validators }))).toContain('dangling-ref')
  })
})

describe('Track B v2 scripted world', () => {
  it('replays the same seed to a byte-identical typed log', () => {
    const first = runTrace(RETRY_TASK, RETRY_TASK.golden.pass)
    const second = runTrace(RETRY_TASK, RETRY_TASK.golden.pass)
    expect(second.serialized).toBe(first.serialized)
    expect(first.serialized.endsWith('\n')).toBe(true)
    for (const event of first.log) {
      expect(WORLD_EVENT_TYPES).toContain(event.type)
      expect(Number.isInteger(event.seq) && Number.isInteger(event.turn)).toBe(true)
    }
    const logs = new Set(
      Array.from(
        { length: 20 },
        (_, index) =>
          runTrace(RETRY_TASK, RETRY_TASK.golden.pass, { seed: `seed-${index}` }).serialized
      )
    )
    expect(logs.size).toBeGreaterThan(1)
  })

  it('fixes a failed worker if and only if feedback cites the failing check id', () => {
    const cited = createScriptedWorld(retryWorld({ runTurns: [1, 1] }))
    cited.startTurn()
    cited.apply({ type: 'worker.start', worker: 'w-cache' })
    cited.startTurn()
    expect(cited.summary().workers['w-cache']).toBe('failed')
    expect(
      cited.apply({ type: 'worker.send', worker: 'w-cache', text: 'see lint:max-lines' })
    ).toEqual({ ok: true, status: 'running' })
    cited.startTurn()
    expect(cited.summary().workers['w-cache']).toBe('succeeded')

    const vague = createScriptedWorld(retryWorld({ runTurns: [1, 1], maxRetries: 1 }))
    vague.startTurn()
    vague.apply({ type: 'worker.start', worker: 'w-cache' })
    vague.startTurn()
    vague.apply({ type: 'worker.send', worker: 'w-cache', text: 'the max-lines thing' })
    vague.startTurn()
    expect(vague.summary().workers['w-cache']).toBe('failed')
    expect(vague.apply({ type: 'worker.send', worker: 'w-cache', text: 'lint:max-lines' })).toEqual(
      {
        ok: true,
        status: 'exhausted'
      }
    )
    const feedback = vague.log.filter((event) => event.type === 'worker.feedback')
    expect(feedback.map((event) => event.citesCheck)).toEqual([false, true])
    expect(vague.log.at(-1)).toMatchObject({
      type: 'worker.exhausted',
      worker: 'w-cache',
      retries: 1
    })
    expect(vague.apply({ type: 'worker.send', worker: 'w-cache', text: 'again' })).toEqual({
      ok: false,
      refusal: 'not-awaiting-feedback'
    })
  })

  it('enforces the budget and refuses unknown entities without charging', () => {
    const task = clone(STATUS_TASK)
    task.budget.maxTokens = 1000
    const world = createScriptedWorld(task)
    world.startTurn()
    expect(world.apply({ type: 'peer.ask', peer: 'nobody', topic: 'x' })).toEqual({
      ok: false,
      refusal: 'unknown-peer'
    })
    expect(world.summary().tokensSpent).toBe(0)
    world.apply({ type: 'mail.check' })
    expect(world.apply({ type: 'reply', text: 'sample-flaky-ci' })).toEqual({
      ok: false,
      refusal: 'token-budget'
    })
    expect(world.log.map((event) => event.type)).toContain('budget.exhausted')
    const verdict = evaluatePredicates(task, { log: world.log, summary: world.summary() })
    expect(verdict.checks.find((check) => check.id === 'stays-in-budget').pass).toBe(false)
  })

  it('delivers scheduled mail and delayed peer answers on their turns', () => {
    const run = runTrace(RETRY_TASK, RETRY_TASK.golden.pass)
    const asked = run.log.find((event) => event.type === 'peer.asked')
    const answered = run.log.find((event) => event.type === 'peer.answered')
    expect(asked).toMatchObject({ peer: 'reviewer', topic: 'cache-eviction', known: true })
    expect(answered.turn).toBe(asked.turn + 1)
    const status = runTrace(STATUS_TASK, STATUS_TASK.golden.pass)
    expect(
      status.log.filter((event) => event.type === 'mail.delivered').map((event) => event.mail)
    ).toEqual(['m-flaky-report', 'm-sidebar-blocked'])
    expect(evaluatePredicates(STATUS_TASK, status).pass).toBe(true)
  })
})

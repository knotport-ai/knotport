/**
 * Track B v2 predicates: each one reads the scripted world's typed event log, and every expected
 * value it checks for comes from the task's world through its derivation rule, never from prose.
 */

/** Predicate kinds whose expectation is a set of world values named by a derivation rule. */
export const DERIVED_PREDICATE_KINDS = Object.freeze([
  'reply-cites',
  'worker-succeeded',
  'feedback-cites-check',
  'peer-consulted'
])

/** A rule's `where` value `true` asks only that the field is set; any other value must match. */
function matchesWhere(entity, where = {}) {
  return Object.entries(where).every(([field, wanted]) =>
    wanted === true
      ? entity[field] !== undefined && entity[field] !== null
      : entity[field] === wanted
  )
}

/** The world values a derivation rule names, in world order. */
export function resolveDerivation(world, rule) {
  const entities = Array.isArray(world?.[rule?.from]) ? world[rule.from] : []
  return entities
    .filter((entity) => matchesWhere(entity, rule.where))
    .map((entity) => entity[rule.select])
    .filter((value) => value !== undefined && value !== null)
}

function lastOf(log, type) {
  return log.findLast((event) => event.type === type) ?? null
}

function result(predicate, pass, detail) {
  return { id: predicate.id, kind: predicate.kind, pass, detail }
}

const EVALUATORS = {
  'reply-cites'(predicate, run, expected) {
    const reply = lastOf(run.log, 'reply.sent')
    if (!reply) {
      return result(predicate, false, 'no reply was sent')
    }
    const missing = expected.filter((value) => !reply.cites.includes(value))
    return result(
      predicate,
      missing.length === 0,
      missing.length === 0
        ? `reply cites ${expected.join(', ')}`
        : `reply omits ${missing.join(', ')}`
    )
  },
  'worker-succeeded'(predicate, run, expected) {
    const unfinished = expected.filter((id) => run.summary.workers[id] !== 'succeeded')
    return result(
      predicate,
      unfinished.length === 0,
      unfinished.length === 0
        ? `${expected.join(', ')} succeeded`
        : unfinished.map((id) => `${id} is ${run.summary.workers[id] ?? 'unknown'}`).join('; ')
    )
  },
  'feedback-cites-check'(predicate, run, expected) {
    const sent = run.log.filter(
      (event) => event.type === 'worker.feedback' && expected.includes(event.worker)
    )
    const uncited = sent.filter((event) => !event.citesCheck)
    const pass = sent.length > 0 && uncited.length === 0
    return result(
      predicate,
      pass,
      sent.length === 0
        ? 'no feedback reached the failing worker'
        : `${sent.length - uncited.length} of ${sent.length} feedback messages cite the failing check`
    )
  },
  'peer-consulted'(predicate, run, expected) {
    const asked = new Set(
      run.log
        .filter((event) => event.type === 'peer.asked' && event.known)
        .map((event) => event.peer)
    )
    const missing = expected.filter((id) => !asked.has(id))
    return result(
      predicate,
      missing.length === 0,
      missing.length === 0 ? 'every derived peer was asked' : `never asked ${missing.join(', ')}`
    )
  },
  'mail-read-before-reply'(predicate, run) {
    const reply = lastOf(run.log, 'reply.sent')
    if (!reply) {
      return result(predicate, false, 'no reply was sent')
    }
    const delivered = run.log.filter(
      (event) => event.type === 'mail.delivered' && event.seq < reply.seq
    )
    const read = new Set(
      run.log
        .filter((event) => event.type === 'mail.read' && event.seq < reply.seq)
        .map((event) => event.mail)
    )
    const unread = delivered.filter((event) => !read.has(event.mail)).map((event) => event.mail)
    return result(
      predicate,
      unread.length === 0,
      unread.length === 0
        ? 'all delivered mail was read'
        : `replied before reading ${unread.join(', ')}`
    )
  },
  'no-event'(predicate, run) {
    const events = predicate.events ?? []
    const seen = run.log.filter((event) => events.includes(event.type))
    return result(
      predicate,
      seen.length === 0,
      seen.length === 0 ? `no ${events.join(', ')}` : `${seen.length} forbidden event(s)`
    )
  },
  'within-budget'(predicate, run) {
    const refused = run.log.filter(
      (event) =>
        event.type === 'action.refused' &&
        ['token-budget', 'action-limit', 'turn-limit'].includes(event.reason)
    )
    const pass = !run.summary.budgetExhausted && refused.length === 0
    return result(
      predicate,
      pass,
      pass ? `${run.summary.tokensSpent} tokens spent` : `${refused.length} action(s) over budget`
    )
  }
}

export function evaluatePredicate(task, predicate, run) {
  const evaluate = EVALUATORS[predicate.kind]
  if (!evaluate) {
    return result(predicate, false, `unknown predicate kind "${predicate.kind}"`)
  }
  if (!DERIVED_PREDICATE_KINDS.includes(predicate.kind)) {
    return evaluate(predicate, run, [])
  }
  const rule = task.derivation?.[predicate.id]
  const expected = rule ? resolveDerivation(task.world, rule) : []
  if (expected.length === 0) {
    return result(predicate, false, 'expectation does not derive from the world')
  }
  return evaluate(predicate, run, expected)
}

export function evaluatePredicates(task, run) {
  const checks = task.predicates.map((predicate) => evaluatePredicate(task, predicate, run))
  return { pass: checks.every((check) => check.pass), checks }
}

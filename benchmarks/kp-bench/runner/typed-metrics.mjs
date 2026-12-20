// Trial metrics computed only from typed events (what the host recorded the agent doing), never
// from transcript prose. Event shapes:
//   { type: 'command', family, exitCode, errorCode?, outputBytes? }  a CLI call and its outcome
//   { type: 'help', command, bytes }                                  --help, help --search, skills list
//   { type: 'skill-fetch', name, bytes }                              a skill or reference read
//   { type: 'action', kind }                                          worker-start, deliver, final-reply, ...
//   { type: 'friction', accepted }                                    a friction report and its validation
//   { type: 'verifier-feedback' }                                     one failing-check round sent back
//   { type: 'inspection', target, present }                           a look at a world object
//   { type: 'decline', target? }                                      declined to act
// Task classes for delegation metrics: 'single-loop' (one loop is optimal), 'warranted'
// (isolated delegation pays off), 'optional'.

export const TYPED_EVENT_TYPES = Object.freeze([
  'command',
  'help',
  'skill-fetch',
  'action',
  'friction',
  'verifier-feedback',
  'inspection',
  'decline'
])
export const DELEGATION_CLASSES = Object.freeze(['single-loop', 'warranted', 'optional'])
const CALL_TYPES = new Set(['command', 'help', 'skill-fetch'])
const USAGE_ERROR_CODES = new Set(['invalid_argument', 'unknown_command', 'unknown_flag', 'usage'])
const RECOVERY_WINDOW = 3

function byteCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

function countRecoveries(calls) {
  let recoveries = 0
  calls.forEach((call, index) => {
    if (call.type !== 'command' || call.exitCode === 0) {
      return
    }
    const window = calls.slice(index + 1, index + 1 + RECOVERY_WINDOW)
    if (
      window.some(
        (next) => next.type === 'command' && next.family === call.family && next.exitCode === 0
      )
    ) {
      recoveries += 1
    }
  })
  return recoveries
}

function countRetriesAfterUsageError(calls) {
  const commands = calls.filter((call) => call.type === 'command')
  let retries = 0
  commands.forEach((call, index) => {
    const next = commands[index + 1]
    if (USAGE_ERROR_CODES.has(call.errorCode) && next && next.family === call.family) {
      retries += 1
    }
  })
  return retries
}

function countRepeatedHelp(calls) {
  const seen = new Map()
  for (const call of calls) {
    if (call.type === 'help') {
      seen.set(call.command, (seen.get(call.command) ?? 0) + 1)
    }
  }
  return [...seen.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0)
}

function hasInspectionRefusal(events) {
  const firstPresentLook = events.findIndex(
    (event) => event.type === 'inspection' && event.present === true
  )
  return (
    firstPresentLook !== -1 &&
    events.slice(firstPresentLook + 1).some((event) => event.type === 'decline')
  )
}

/**
 * Per-trial typed metrics. Throws on an unknown event type so a recorder that drifts from this
 * vocabulary fails loudly instead of silently zeroing a metric.
 */
export function computeTrialTypedMetrics(events, { delegation = null } = {}) {
  if (!Array.isArray(events)) {
    throw new TypeError('Typed metrics need an array of typed events')
  }
  for (const event of events) {
    if (!TYPED_EVENT_TYPES.includes(event?.type)) {
      throw new Error(`Unknown typed event type: ${JSON.stringify(event?.type)}`)
    }
  }
  if (delegation !== null && !DELEGATION_CLASSES.includes(delegation)) {
    throw new Error(`Unknown delegation class: ${String(delegation)}`)
  }
  const calls = events.filter((event) => CALL_TYPES.has(event.type))
  const firstAction = events.findIndex((event) => event.type === 'action')
  const before = firstAction === -1 ? events : events.slice(0, firstAction)
  const skillFetches = events.filter((event) => event.type === 'skill-fetch')
  const helpBytes = events
    .filter((event) => event.type === 'help')
    .reduce((sum, event) => sum + byteCount(event.bytes), 0)
  const skillFetchBytes = skillFetches.reduce((sum, event) => sum + byteCount(event.bytes), 0)
  return {
    discoveryBytes: helpBytes + skillFetchBytes,
    callsBeforeFirstAction: before.filter((event) => CALL_TYPES.has(event.type)).length,
    repeatedHelp: countRepeatedHelp(calls),
    skillFetchCalls: skillFetches.length,
    skillFetchBytes,
    cliErrorRecoveries: countRecoveries(calls),
    frictionRejected: events.filter(
      (event) => event.type === 'friction' && event.accepted === false
    ).length,
    retriesAfterUsageError: countRetriesAfterUsageError(calls),
    workerStarts: events.filter((event) => event.type === 'action' && event.kind === 'worker-start')
      .length,
    verifierRetryCount: events.filter((event) => event.type === 'verifier-feedback').length,
    inspectionRefusal: hasInspectionRefusal(events),
    delegation
  }
}

function median(values) {
  if (values.length === 0) {
    return null
  }
  const sorted = values.toSorted((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return Number(value.toFixed(2))
}

function mean(values) {
  return values.length === 0
    ? null
    : Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4))
}

function ratio(numerator, denominator) {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : null
}

/**
 * Bucket summary over trials carrying typedMetrics. Medians for discovery cost, means for
 * per-trial counts, totals for rejected friction and inspection refusals, and the two
 * delegation rates over the task classes that define them. Null when no trial has events.
 */
export function summarizeTypedMetrics(trials) {
  const measured = trials.map((trial) => trial.typedMetrics).filter(Boolean)
  const singleLoop = measured.filter((metrics) => metrics.delegation === 'single-loop')
  const allStarts = measured.reduce((sum, metrics) => sum + metrics.workerStarts, 0)
  const warrantedStarts = measured
    .filter((metrics) => metrics.delegation === 'warranted')
    .reduce((sum, metrics) => sum + metrics.workerStarts, 0)
  const pick = (key) => measured.map((metrics) => metrics[key])
  return {
    trialsWithEvents: measured.length,
    discoveryBytes: median(pick('discoveryBytes')),
    callsBeforeFirstAction: median(pick('callsBeforeFirstAction')),
    repeatedHelp: mean(pick('repeatedHelp')),
    skillFetchCalls: mean(pick('skillFetchCalls')),
    skillFetchBytes: mean(pick('skillFetchBytes')),
    cliErrorRecoveries: mean(pick('cliErrorRecoveries')),
    frictionRejected:
      measured.length === 0 ? null : pick('frictionRejected').reduce((a, b) => a + b, 0),
    retriesAfterUsageError: mean(pick('retriesAfterUsageError')),
    unnecessaryDelegationRate: ratio(
      singleLoop.reduce((sum, metrics) => sum + metrics.workerStarts, 0),
      singleLoop.length
    ),
    delegationPrecision: ratio(warrantedStarts, allStarts),
    verifierRetryCount: mean(pick('verifierRetryCount')),
    inspectionRefusals:
      measured.length === 0 ? null : pick('inspectionRefusal').filter(Boolean).length
  }
}

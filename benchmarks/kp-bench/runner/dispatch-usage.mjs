/**
 * Parser and normalizer for per-dispatch token usage payloads from
 * `knotport orchestration worker-show --dispatch <id> --json` and
 * `knotport orchestration dispatch-show --task <id> --json`.
 *
 * Expected input shape:
 * { input, output, cached, cache_write, reports, sources, unreported_fields, updated_at, sessions }
 */

function toNonNegativeInt(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0
}

function normalizeFieldName(name) {
  return String(name ?? '')
    .trim()
    .toLowerCase()
}

/**
 * Normalize a per-dispatch `usage` object into scorecard token metrics while
 * preserving `unreported_fields` so missing cache fields yield `null` rather
 * than NaN or false zeros.
 */
export function normalizeDispatchUsage(usage) {
  if (!usage || typeof usage !== 'object') {
    return {
      tokens: null,
      unreportedFields: [],
      cacheReported: false,
      cacheHitRate: null,
      reports: 0,
      sources: []
    }
  }

  const unreportedList = Array.isArray(usage.unreported_fields)
    ? usage.unreported_fields.map(normalizeFieldName).filter(Boolean)
    : []
  const unreportedSet = new Set(unreportedList)

  const inputMissing =
    unreportedSet.has('input') ||
    unreportedSet.has('input_tokens') ||
    typeof usage.input !== 'number' ||
    !Number.isFinite(usage.input)
  const outputMissing =
    unreportedSet.has('output') ||
    unreportedSet.has('output_tokens') ||
    typeof usage.output !== 'number' ||
    !Number.isFinite(usage.output)
  const cachedMissing =
    unreportedSet.has('cached') ||
    unreportedSet.has('cached_input') ||
    unreportedSet.has('cached_input_tokens') ||
    typeof usage.cached !== 'number' ||
    !Number.isFinite(usage.cached)
  const cacheWriteMissing =
    unreportedSet.has('cache_write') ||
    unreportedSet.has('cache_write_input_tokens') ||
    typeof usage.cache_write !== 'number' ||
    !Number.isFinite(usage.cache_write)

  if (inputMissing && !unreportedSet.has('input')) {
    unreportedSet.add('input')
  }
  if (outputMissing && !unreportedSet.has('output')) {
    unreportedSet.add('output')
  }
  if (cachedMissing && !unreportedSet.has('cached')) {
    unreportedSet.add('cached')
  }
  if (cacheWriteMissing && !unreportedSet.has('cache_write')) {
    unreportedSet.add('cache_write')
  }

  const tokens = {
    input: inputMissing ? 0 : toNonNegativeInt(usage.input),
    output: outputMissing ? 0 : toNonNegativeInt(usage.output),
    cachedInput: cachedMissing ? 0 : toNonNegativeInt(usage.cached),
    cacheWrite: cacheWriteMissing ? 0 : toNonNegativeInt(usage.cache_write)
  }

  const cacheReported = !inputMissing && !cachedMissing
  const denominator = tokens.input + tokens.cachedInput
  const cacheHitRate =
    cacheReported && denominator > 0 ? Number((tokens.cachedInput / denominator).toFixed(4)) : null

  return {
    tokens,
    unreportedFields: [...unreportedSet].toSorted(),
    cacheReported,
    cacheHitRate,
    reports: toNonNegativeInt(usage.reports),
    sources: Array.isArray(usage.sources) ? [...usage.sources] : []
  }
}

/**
 * Count human-intervention turns from a dispatch/run mailbox summary:
 * ask + escalation + decision_gate + Needs you transitions.
 */
export function countHumanInterventions(mail = {}, needsYouCount = 0) {
  return (
    toNonNegativeInt(mail.ask) +
    toNonNegativeInt(mail.escalation) +
    toNonNegativeInt(mail.decision_gate) +
    toNonNegativeInt(mail.decisionGate) +
    toNonNegativeInt(mail.needs_you) +
    toNonNegativeInt(mail.needsYou) +
    toNonNegativeInt(needsYouCount)
  )
}

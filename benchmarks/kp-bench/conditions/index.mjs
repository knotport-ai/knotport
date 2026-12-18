// Validates a task's fixtures.conditions[] against conditions.schema.json and drives the matching
// controllers: each condition fires once when its trigger is due, and dispose() tears every
// controller down in reverse order even when one of them fails.

import path from 'node:path'
import { createSchemaValidators, formatAjvErrors } from '../runner/schema-validation.mjs'
import { BaseDriftInjector } from './base-drift.mjs'
import { ProcessFaultController } from './process-fault.mjs'
import { ProviderLimitInjector } from './provider-limit-injector.mjs'
import { ServeRestartController } from './serve-restart.mjs'
import { TelemetryInjector } from './telemetry-injector.mjs'

export { BaseDriftInjector, BaseDriftRefusal } from './base-drift.mjs'
export {
  BenchmarkProcessRegistry,
  ProcessFaultController,
  ProcessFaultRefusal
} from './process-fault.mjs'
export { ProviderLimitInjector, buildRateLimitState } from './provider-limit-injector.mjs'
export { GatewayProxy, ServeRestartController } from './serve-restart.mjs'
export { TelemetryInjector } from './telemetry-injector.mjs'

const SCHEMA_DIR = path.resolve(import.meta.dirname, '..', 'schema')

/** Controller factories by condition kind; `context` carries each kind's seam. */
export const CONDITION_CONTROLLERS = Object.freeze({
  'telemetry-policy': (condition, context) => new TelemetryInjector(condition, context.telemetry),
  'provider-limit': (condition, context) =>
    new ProviderLimitInjector(condition, context.providerLimit),
  'process-fault': (condition, context) => new ProcessFaultController(condition, context.process),
  'serve-restart': (condition, context) => new ServeRestartController(condition, context.serve),
  'base-drift': (condition, context) => new BaseDriftInjector(condition, context.baseDrift)
})

let cachedValidator = null
function conditionValidator() {
  cachedValidator ??= createSchemaValidators(SCHEMA_DIR).validateCondition
  return cachedValidator
}

/** Validate every condition; returns { ok, errors: [{ index, messages }] }. */
export function validateConditions(conditions) {
  if (!Array.isArray(conditions)) {
    return {
      ok: false,
      errors: [{ index: null, messages: ['fixtures.conditions must be an array'] }]
    }
  }
  const validate = conditionValidator()
  const errors = []
  conditions.forEach((condition, index) => {
    if (!validate(condition)) {
      errors.push({ index, messages: formatAjvErrors(validate.errors) })
    }
  })
  return { ok: errors.length === 0, errors }
}

/**
 * Whether a trigger is due for the trial's progress ({ turn, seconds, phase, worker }). Every
 * field the trigger sets must be satisfied; `worker` narrows it to one worker's progress.
 */
export function isTriggerDue(at, progress) {
  if (at.worker !== undefined && progress.worker !== at.worker) {
    return false
  }
  if (at.turn !== undefined && !(progress.turn >= at.turn)) {
    return false
  }
  if (at.seconds !== undefined && !(progress.seconds >= at.seconds)) {
    return false
  }
  if (at.phase !== undefined && progress.phase !== at.phase) {
    return false
  }
  return true
}

/**
 * Build the controllers for a validated condition list. The returned handle fires due conditions
 * once each and must be disposed in a finally block (or use withConditions).
 */
export function createConditionSet(conditions, context = {}) {
  const validation = validateConditions(conditions)
  if (!validation.ok) {
    const detail = validation.errors
      .map((error) => `#${error.index}: ${error.messages.join('; ')}`)
      .join(' | ')
    throw new Error(`Invalid fixtures.conditions: ${detail}`)
  }
  // Constructors only validate and store options; resources are acquired in start() or fire().
  const entries = conditions.map((condition) => ({
    condition,
    controller: CONDITION_CONTROLLERS[condition.kind](condition, context),
    fired: false
  }))
  const results = []
  let disposed = false

  async function fireEntry(entry, progress) {
    entry.fired = true
    const result = await entry.controller.fire()
    const record = { kind: entry.condition.kind, at: entry.condition.at, progress, result }
    results.push(record)
    return record
  }

  return {
    controllers: entries.map((entry) => entry.controller),
    results,
    /** Start controllers that serve state before their trigger (telemetry sockets, servers). */
    async start() {
      for (const entry of entries) {
        await entry.controller.start?.()
      }
    },
    /** Fire every not-yet-fired condition whose trigger is due, in declaration order. */
    async fireDue(progress) {
      const fired = []
      for (const entry of entries) {
        if (!entry.fired && isTriggerDue(entry.condition.at, progress)) {
          fired.push(await fireEntry(entry, progress))
        }
      }
      return fired
    },
    /** Fire one condition by index regardless of its trigger. */
    async fire(index) {
      return fireEntry(entries[index], { manual: true })
    },
    async dispose() {
      if (disposed) {
        return []
      }
      disposed = true
      const outcomes = []
      const failures = []
      for (const entry of entries.toReversed()) {
        try {
          outcomes.push(await entry.controller.dispose())
        } catch (error) {
          failures.push(error)
        }
      }
      if (failures.length > 0) {
        throw new AggregateError(
          failures,
          `${failures.length} condition controller(s) failed to tear down`
        )
      }
      return outcomes
    }
  }
}

/** Run fn with a started condition set and always tear it down. */
export async function withConditions(conditions, context, fn) {
  const set = createConditionSet(conditions, context)
  try {
    await set.start()
    return await fn(set)
  } finally {
    await set.dispose()
  }
}

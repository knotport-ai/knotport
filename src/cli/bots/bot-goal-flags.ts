// How `knotport bot goal` flags say what to watch and when to speak.
import {
  GOAL_CADENCE_DEFAULTS,
  GOAL_DIGEST_SLOTS,
  type GoalCadence
} from '../../shared/bots/bot-goal-cadence'
import type { GoalProbeInput, GoalUrgentPredicate } from '../../shared/bots/bot-goal-probes'
import type { HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRepeatedStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

type Flags = HandlerContext['flags']

const invalid = (message: string): RuntimeClientError =>
  new RuntimeClientError('invalid_argument', message)

/** `name:key=value,key=value`, with every value a key was given. */
function named(flag: string, text: string): { name: string; fields: Map<string, string[]> } {
  const [, name = '', rest = ''] = /^([^:]*):?(.*)$/s.exec(text.trim()) ?? []
  const fields = new Map<string, string[]>()
  for (const part of rest.split(',').filter((entry) => entry.trim())) {
    const at = part.indexOf('=')
    if (at < 1) {
      throw invalid(`--${flag} takes <name>:<key>=<value>,...; "${part}" has no value`)
    }
    const key = part.slice(0, at).trim()
    fields.set(key, [...(fields.get(key) ?? []), part.slice(at + 1).trim()])
  }
  if (!name) {
    throw invalid(`--${flag} needs a name before the colon`)
  }
  return { name, fields }
}

/** Fields that take several values, so one value is still a list. */
const LISTS: ReadonlySet<string> = new Set(['events', 'in'])

const typed = (value: string): string | number | boolean =>
  value === 'true' || value === 'false'
    ? value === 'true'
    : /^\d{1,9}$/.test(value)
      ? Number(value)
      : value

function urgentPredicate(text: string): GoalUrgentPredicate {
  const { name, fields } = named('urgent-when', text)
  const where = Object.fromEntries(
    [...fields].map(([key, values]) => [key, typed(values.at(-1) ?? '')])
  )
  return { event: name, ...(fields.size > 0 ? { where } : {}) }
}

/** The host checks each adapter's own fields, and says which one is wrong. */
export function goalProbesFlag(flags: Flags): Record<string, unknown>[] {
  const urgentWhen = getRepeatedStringFlag(flags, 'urgent-when').map(urgentPredicate)
  const sources = getRepeatedStringFlag(flags, 'source')
  if (urgentWhen.length > 0 && sources.length === 0) {
    throw invalid('--urgent-when needs a --source')
  }
  return sources.map((text) => {
    const { name, fields } = named('source', text)
    const target: GoalProbeInput['target'] = {}
    for (const [key, values] of fields) {
      target[key] = LISTS.has(key) || values.length > 1 ? values : values[0]
    }
    return { adapter: name, target, urgentWhen }
  })
}

/** The cadence flags over what holds now; undefined when none was given. */
export function goalCadenceFlags(
  flags: Flags,
  current: GoalCadence = GOAL_CADENCE_DEFAULTS
): GoalCadence | undefined {
  const digest = getOptionalStringFlag(flags, 'digest')
  const quiet = getOptionalStringFlag(flags, 'quiet')
  const everyDay = flags.get('every-day') === true
  const weekdays = flags.get('weekdays-only') === true
  if (everyDay && weekdays) {
    throw invalid('Use --every-day or --weekdays-only, not both')
  }
  if (digest === undefined && quiet === undefined && !everyDay && !weekdays) {
    return undefined
  }
  return {
    ...current,
    ...(digest !== undefined ? { digest: digestSlots(digest) } : {}),
    ...(quiet !== undefined ? { quiet: quietHours(quiet) } : {}),
    ...(everyDay || weekdays ? { weekdaysOnly: weekdays } : {})
  }
}

function digestSlots(text: string): GoalCadence['digest'] {
  if (text === 'none') {
    return []
  }
  const asked = text.split(',').map((slot) => slot.trim())
  const slots = GOAL_DIGEST_SLOTS.filter((slot) => asked.includes(slot))
  if (slots.length !== new Set(asked).size) {
    throw invalid(`--digest takes ${GOAL_DIGEST_SLOTS.join(',')} or none`)
  }
  return slots
}

function quietHours(text: string): GoalCadence['quiet'] {
  if (text === 'none') {
    return null
  }
  const [, from, to] = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(text) ?? []
  if (!from || !to) {
    throw invalid('--quiet takes 22:00-08:00 or none')
  }
  return { from, to }
}

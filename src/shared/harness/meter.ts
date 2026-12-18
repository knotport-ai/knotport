// The Live Resource Meter: one machine-parsable line an agent reads before planning more work.
// Pure and deterministic: callers pass every reading in, so the same input renders the same line.
import type { ResourcesSnapshot } from '../orchestration/resources-snapshot'

/** Elapsed time moves the change bucket once per this many milliseconds. */
export const METER_ELAPSED_BUCKET_MS = 15 * 60_000
/** Context use moves the change bucket once per this many percentage points. */
export const METER_CONTEXT_BAND_PCT = 10
export const METER_LINE_MAX_CHARS = 200
export const METER_PREFIX = '[Knotport meter]'

type PolicyMode = ResourcesSnapshot['power']['policyMode']
type MemoryPressure = ResourcesSnapshot['host']['memoryPressure']
type CooldownReason = NonNullable<ResourcesSnapshot['providers'][number]['cooldown']>['reason']

export type MeterProvider = {
  name: string
  /** Null when the account is ready. */
  cooldown: { reason: CooldownReason; remainingMs: number } | null
}

/** Every reading is optional: null renders `?`, never a dropped field. */
export type MeterInput = {
  elapsedMs: number | null
  turn: number | null
  /** `estimated`: derived from token totals rather than a provider-reported context window. */
  context: { percent: number; estimated: boolean } | null
  /** Null or empty: no account readings. */
  providers: readonly MeterProvider[] | null
  /** The account the last failover moved off, if any. */
  failoverFrom: string | null
  host: {
    policyMode: PolicyMode
    cpuBusyPct: number | null
    memoryPressure: MemoryPressure
  } | null
  /** Host worker slots in use of the governor's target. */
  slots: { active: number; target: number } | null
  /** The Run's active workers of its breadth cap. */
  run: { active: number; max: number } | null
}

export const UNKNOWN_METER_INPUT: MeterInput = Object.freeze({
  elapsedMs: null,
  turn: null,
  context: null,
  providers: null,
  failoverFrom: null,
  host: null,
  slots: null,
  run: null
})

/** Battery-low and sleep-paused hosts ask agents to hold new worker starts. The meter states an
 *  instruction, not a refusal: the governor lowers its slot target on those hosts and starts past
 *  that target queue for a slot, but admission never refuses one (the only start refusal in
 *  `assertCallerMayDispatchWorker` is confinement). */
export function meterPolicyHoldsStarts(mode: PolicyMode): boolean {
  return mode === 'battery-low' || mode === 'sleep-paused'
}

const PROVIDER_NAME_MAX = 16
const PROVIDERS_SHOWN_MAX = 4

function finite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function count(value: number | null | undefined): string {
  return finite(value) ? String(Math.max(0, Math.round(value))) : '?'
}

function elapsedText(ms: number | null): string {
  if (!finite(ms) || ms < 0) {
    return '?'
  }
  const minutes = Math.floor(ms / 60_000)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

function contextText(context: MeterInput['context']): string {
  if (!context || !finite(context.percent)) {
    return '?'
  }
  const percent = Math.max(0, Math.round(context.percent))
  return context.estimated ? `~${percent}% (est)` : `${percent}%`
}

function oneWord(text: string, max: number): string {
  const word = text.replace(/[^\w.@-]+/g, '-').replace(/^-+|-+$/g, '')
  return (word.length > max ? word.slice(0, max) : word) || '?'
}

function waitText(ms: number): string {
  if (!finite(ms) || ms <= 0) {
    return ''
  }
  const minutes = Math.ceil(ms / 60_000)
  return minutes < 60 ? ` ${minutes}m` : ` ${Math.ceil(minutes / 60)}h`
}

function providerText({ name, cooldown }: MeterProvider): string {
  const label = oneWord(name, PROVIDER_NAME_MAX)
  if (!cooldown) {
    return `${label} ok`
  }
  const state = cooldown.reason === 'quota' ? 'cooldown' : cooldown.reason
  return `${label} ${state}${waitText(cooldown.remainingMs)}`
}

function sortedProviders(providers: readonly MeterProvider[]): MeterProvider[] {
  return [...providers].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** The quota field naming at most `shown` accounts; `?` when there are none. */
function quotaText(input: MeterInput, shown: number): string {
  const providers = input.providers ? sortedProviders(input.providers) : []
  if (providers.length === 0) {
    return '?'
  }
  // Cooling accounts first, so a cut list still names those that cannot take work.
  const ordered = [
    ...providers.filter((provider) => provider.cooldown),
    ...providers.filter((provider) => !provider.cooldown)
  ]
  const named = ordered.slice(0, shown).map(providerText)
  const more = ordered.length - named.length
  const failover = input.failoverFrom ? ` (failover from ${oneWord(input.failoverFrom, 16)})` : ''
  const list = named.length
    ? `${named.join(' / ')}${more > 0 ? ` +${more} more` : ''}`
    : `${more} accounts`
  return `${list}${failover}`
}

function memoryText(pressure: MemoryPressure): string {
  return pressure === 'normal' ? 'ok' : pressure === 'unknown' ? '?' : pressure
}

function hostText(host: MeterInput['host']): string {
  if (!host) {
    return '? cpu ? mem ?'
  }
  if (meterPolicyHoldsStarts(host.policyMode)) {
    return `${host.policyMode}: hold new starts`
  }
  const mode = host.policyMode === 'unknown' ? '?' : host.policyMode
  const cpu = finite(host.cpuBusyPct) ? `${count(host.cpuBusyPct)}%` : '?'
  return `${mode} cpu ${cpu} mem ${memoryText(host.memoryPressure)}`
}

function fraction(value: { active: number; target?: number; max?: number } | null): string {
  if (!value) {
    return '?/?'
  }
  return `${count(value.active)}/${count(value.target ?? value.max)}`
}

/** `[Knotport meter] elapsed 00:42 · turn 17 · context ~61% (est) · quota claude ok / codex
 *  cooldown 9m · host ac-full cpu 38% mem ok · slots 2/3 (run 5/8)`: fixed field order, at most
 *  200 characters, `?` for anything unknown. */
export function renderMeterLine(input: MeterInput): string {
  const line = (shown: number) =>
    [
      `${METER_PREFIX} elapsed ${elapsedText(input.elapsedMs)}`,
      `turn ${count(input.turn)}`,
      `context ${contextText(input.context)}`,
      `quota ${quotaText(input, shown)}`,
      `host ${hostText(input.host)}`,
      `slots ${fraction(input.slots)} (run ${fraction(input.run)})`
    ].join(' · ')
  // Fewer named accounts before any cut, so every later field survives.
  for (let shown = PROVIDERS_SHOWN_MAX; shown >= 0; shown--) {
    const text = line(shown)
    if (text.length <= METER_LINE_MAX_CHARS) {
      return text
    }
  }
  const text = line(0)
  return `${text.slice(0, METER_LINE_MAX_CHARS - 1)}…`
}

function full(value: { active: number; target?: number; max?: number } | null): string {
  if (!value || !finite(value.active)) {
    return '?'
  }
  const limit = value.target ?? value.max
  return finite(limit) ? (value.active >= limit ? 'full' : 'open') : '?'
}

/** Changes only when elapsed crosses a 15-minute bucket, context crosses a 10% band, or an
 *  account's quota or failover state, the power policy, memory pressure or slot availability
 *  changes. Turn counts, CPU and cooldown countdowns never move it. */
export function meterChangeBucket(input: MeterInput): string {
  const elapsed =
    finite(input.elapsedMs) && input.elapsedMs >= 0
      ? String(Math.floor(input.elapsedMs / METER_ELAPSED_BUCKET_MS))
      : '?'
  const context =
    input.context && finite(input.context.percent)
      ? String(Math.floor(Math.max(0, input.context.percent) / METER_CONTEXT_BAND_PCT))
      : '?'
  const providers = input.providers
    ? sortedProviders(input.providers)
        .map(({ name, cooldown }) => `${name}=${cooldown?.reason ?? 'ok'}`)
        .join(',')
    : '?'
  return [
    `e${elapsed}`,
    `c${context}`,
    `q${providers}`,
    `f${input.failoverFrom ?? ''}`,
    `p${input.host?.policyMode ?? '?'}`,
    `m${input.host?.memoryPressure ?? '?'}`,
    `s${full(input.slots)}`,
    `r${full(input.run)}`
  ].join('|')
}

/** The host's share of the meter from one resources snapshot: accounts, power, memory and slots. */
export function meterInputFromResources(
  snapshot: ResourcesSnapshot,
  now: number
): Pick<MeterInput, 'providers' | 'failoverFrom' | 'host' | 'slots'> {
  return {
    providers: snapshot.providers.map(({ name, cooldown }) => ({
      name,
      cooldown:
        cooldown && cooldown.until > now
          ? { reason: cooldown.reason, remainingMs: cooldown.until - now }
          : null
    })),
    failoverFrom: snapshot.recentFailover?.from ?? null,
    host: {
      policyMode: snapshot.power.policyMode,
      cpuBusyPct: snapshot.host.cpuBusyPct,
      memoryPressure: snapshot.host.memoryPressure
    },
    slots: snapshot.slots
      ? { active: snapshot.slots.activeWorkers, target: snapshot.slots.targetSlots }
      : null
  }
}

/** `text` with the meter as its last line; unchanged when there is no meter. */
export function withMeterLine(text: string, meter: string | null | undefined): string {
  const line = meter?.replace(/\s+/g, ' ').trim()
  if (!line) {
    return text
  }
  return text ? `${text.replace(/\n+$/, '')}\n${line}` : line
}

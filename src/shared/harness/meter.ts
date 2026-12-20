// The Live Resource Meter: one machine-parsable line an agent reads before planning more work.
// Pure and deterministic: callers pass every reading in, so the same input renders the same line.
import type { ResourcesSnapshot } from '../orchestration/resources-snapshot'
import type { HarnessMeterCadence, HarnessPacing } from './harness-profile'

/** Elapsed time moves the change bucket once per this many milliseconds. */
export const METER_ELAPSED_BUCKET_MS = 15 * 60_000
/** Context use moves the change bucket once per this many percentage points. */
export const METER_CONTEXT_BAND_PCT = 10
/** Budget-fraction milestones that move the change bucket (25%, 50%, 75%, 90%). */
export const METER_BUDGET_FRACTION_BUCKETS = [0.25, 0.5, 0.75, 0.9] as const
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
  /** Wall-clock budget in milliseconds; null explicitly renders `no time limit`, undefined omits it. */
  timeBudgetMs?: number | null
  turn: number | null
  /** `estimated`: derived from token totals rather than a provider-reported context window. */
  context: { percent: number; estimated: boolean } | null
  /** Optional total token budget for this Dispatch. */
  tokenBudget?: number | null
  /** Real token usage spent so far (lower bound from provider reports). */
  tokensSpent?: number | null
  /** Optional pacing guidance (`quick` or `thorough`). */
  pacing?: HarnessPacing | null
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

/** Second-resolution duration: `MM:SS` under one hour, `HH:MM:SS` from one hour up. */
export function formatMeterDuration(ms: number | null): string {
  if (!finite(ms) || ms < 0) {
    return '?'
  }
  const totalSeconds = Math.floor(ms / 1_000)
  const hours = Math.floor(totalSeconds / 3_600)
  const minutes = Math.floor((totalSeconds % 3_600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function formatTokenAmount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens))
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  }
  if (safe >= 1_000) {
    return `${Math.round(safe / 1_000)}k`
  }
  return String(safe)
}

function elapsedSegment(input: Pick<MeterInput, 'elapsedMs' | 'timeBudgetMs'>): string {
  const elapsed = formatMeterDuration(input.elapsedMs)
  if (finite(input.timeBudgetMs) && input.timeBudgetMs > 0) {
    return `${METER_PREFIX} elapsed ${elapsed} of ${formatMeterDuration(input.timeBudgetMs)}`
  }
  if (input.timeBudgetMs === null) {
    return `${METER_PREFIX} elapsed ${elapsed} · no time limit`
  }
  return `${METER_PREFIX} elapsed ${elapsed}`
}

function tokenBudgetSegment(input: Pick<MeterInput, 'tokenBudget' | 'tokensSpent'>): string | null {
  if (!finite(input.tokenBudget) || input.tokenBudget <= 0) {
    return null
  }
  const spent = finite(input.tokensSpent) && input.tokensSpent >= 0 ? input.tokensSpent : 0
  return `tokens ${formatTokenAmount(spent)} of ${formatTokenAmount(input.tokenBudget)}`
}

function pacingSegment(pacing: MeterInput['pacing']): string | null {
  return pacing === 'quick' || pacing === 'thorough' ? `pacing ${pacing}` : null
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

function hostText(host: MeterInput['host'], compact = false): string {
  if (!host) {
    return compact ? '?' : '? cpu ? mem ?'
  }
  if (meterPolicyHoldsStarts(host.policyMode)) {
    return `${host.policyMode}: hold new starts`
  }
  const mode = host.policyMode === 'unknown' ? '?' : host.policyMode
  if (compact) {
    return `${mode} mem ${memoryText(host.memoryPressure)}`
  }
  const cpu = finite(host.cpuBusyPct) ? `${count(host.cpuBusyPct)}%` : '?'
  return `${mode} cpu ${cpu} mem ${memoryText(host.memoryPressure)}`
}

function fraction(value: { active: number; target?: number; max?: number } | null): string {
  if (!value) {
    return '?/?'
  }
  return `${count(value.active)}/${count(value.target ?? value.max)}`
}

/** `[Knotport meter] elapsed 00:12 of 01:00 · turn 3 · context ~41% (est) · tokens 212k of 600k ·
 *  pacing thorough · quota claude ok · host ac-full cpu 38% mem ok · slots 2/3 (run 5/8)`:
 *  fixed field order, strictly at most 200 characters, `?` for anything unknown. */
export function renderMeterLine(input: MeterInput): string {
  const tokens = tokenBudgetSegment(input)
  const pacing = pacingSegment(input.pacing)
  const build = (
    shown: number,
    options: { compactHost?: boolean; omitUnknownHost?: boolean } = {}
  ) => {
    const segments = [
      elapsedSegment(input),
      `turn ${count(input.turn)}`,
      `context ${contextText(input.context)}`
    ]
    if (tokens) {
      segments.push(tokens)
    }
    if (pacing) {
      segments.push(pacing)
    }
    if (!options.omitUnknownHost || (input.providers && input.providers.length > 0)) {
      segments.push(`quota ${quotaText(input, shown)}`)
    }
    if (!options.omitUnknownHost || input.host !== null) {
      segments.push(`host ${hostText(input.host, options.compactHost)}`)
    }
    segments.push(`slots ${fraction(input.slots)} (run ${fraction(input.run)})`)
    return segments.join(' · ')
  }
  // Fewer named accounts before compacting host or cutting, so budgets and slots survive.
  for (let shown = PROVIDERS_SHOWN_MAX; shown >= 0; shown--) {
    const text = build(shown)
    if (text.length <= METER_LINE_MAX_CHARS) {
      return text
    }
  }
  const compactHost = build(0, { compactHost: true })
  if (compactHost.length <= METER_LINE_MAX_CHARS) {
    return compactHost
  }
  const compactUnknown = build(0, { compactHost: true, omitUnknownHost: true })
  if (compactUnknown.length <= METER_LINE_MAX_CHARS) {
    return compactUnknown
  }
  return `${compactUnknown.slice(0, METER_LINE_MAX_CHARS - 1)}…`
}

function full(value: { active: number; target?: number; max?: number } | null): string {
  if (!value || !finite(value.active)) {
    return '?'
  }
  const limit = value.target ?? value.max
  return finite(limit) ? (value.active >= limit ? 'full' : 'open') : '?'
}

/** Bucket for a spent/budget ratio at 25%, 50%, 75%, 90% and 100% milestones. */
export function meterBudgetFractionBucket(
  spent: number | null | undefined,
  budget: number | null | undefined
): string {
  if (!finite(budget) || budget <= 0) {
    return '-'
  }
  if (!finite(spent) || spent < 0) {
    return '?'
  }
  const ratio = spent / budget
  if (ratio >= 1) {
    return '100'
  }
  let bucket = 0
  for (const milestone of METER_BUDGET_FRACTION_BUCKETS) {
    if (ratio >= milestone) {
      bucket = Math.round(milestone * 100)
    }
  }
  return String(bucket)
}

/** Changes when elapsed crosses a 15-minute bucket, context crosses a 10% band, a time or token
 *  budget crosses 25%/50%/75%/90%/100%, pacing changes, or an account's quota/failover, power
 *  policy, memory pressure or slot availability changes. Under `every-turn` cadence, each turn
 *  also moves the bucket; under `milestones` (default), turn ticks inside thresholds do not. */
export function meterChangeBucket(
  input: MeterInput,
  cadence: HarnessMeterCadence = 'milestones'
): string {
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
  const parts = [
    `e${elapsed}`,
    `tb${meterBudgetFractionBucket(input.elapsedMs, input.timeBudgetMs)}`,
    `kb${meterBudgetFractionBucket(input.tokensSpent, input.tokenBudget)}`,
    `pc${input.pacing ?? '-'}`,
    `c${context}`,
    `q${providers}`,
    `f${input.failoverFrom ?? ''}`,
    `p${input.host?.policyMode ?? '?'}`,
    `m${input.host?.memoryPressure ?? '?'}`,
    `s${full(input.slots)}`,
    `r${full(input.run)}`
  ]
  if (cadence === 'every-turn') {
    parts.push(`t${count(input.turn)}`)
  }
  return parts.join('|')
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

import type { ResourceTelemetrySnapshot } from '../../../../shared/orchestration/resource-telemetry'
import type { GovernorState } from '../../../../shared/orchestration/scheduler'

type Config = { adaptive: boolean; minSlots: number; maxSlots: number }
type Signal = {
  state: GovernorState['pressureState']
  reason: GovernorState['lastDecisionReason']
  batteryOnly?: boolean
}

export function hostSlotBounds(threads: number, memoryMiB: number, override = 0) {
  const automatic = Math.max(1, Math.floor(Math.min(threads * 0.75, memoryMiB / 3072)))
  const maxSlots =
    Number.isInteger(override) && override > 0 && override <= 256 ? override : automatic
  return { minSlots: Math.min(2, maxSlots), maxSlots }
}

export function classifyResourceTelemetry(
  sample: ResourceTelemetrySnapshot | undefined,
  now: number
): Signal {
  if (
    !sample ||
    sample.stale ||
    now - sample.sampledAtMs > 3000 ||
    sample.sampledAtMs > now ||
    sample.power.policyMode === 'sleep-paused'
  ) {
    return { state: 'unknown', reason: 'waiting' }
  }
  const { host, power } = sample
  const free =
    host.ramTotalMiB && host.ramUsedMiB !== null ? host.ramTotalMiB - host.ramUsedMiB : null
  if (power.thermal === 'serious' || power.thermal === 'critical') {
    return { state: 'urgent', reason: power.thermal }
  }
  if (host.memoryPressure === 'critical' || (free !== null && free < 384)) {
    return { state: 'urgent', reason: 'memoryCritical' }
  }
  if (power.lowPowerMode) {
    return { state: 'urgent', reason: 'lowPower' }
  }
  if (
    host.memoryPressure === 'warning' ||
    (free !== null && free < 1024) ||
    ((host.swapUsedMiB ?? 0) >= 2048 && free !== null && free < 2048)
  ) {
    return { state: 'pressure', reason: 'memory' }
  }
  if ((host.cpuBusyPct ?? 0) >= 88 || (host.foregroundHeadroomPct ?? 100) < 10) {
    return { state: 'pressure', reason: 'cpu' }
  }
  if (power.source === 'battery') {
    return { state: 'pressure', reason: 'battery', batteryOnly: true }
  }
  if (
    host.cpuBusyPct !== null &&
    host.cpuBusyPct < 65 &&
    (host.foregroundHeadroomPct ?? 100) >= 25 &&
    host.memoryPressure === 'normal' &&
    free !== null &&
    free >= 2048 &&
    power.source === 'ac' &&
    power.lowPowerMode === false &&
    power.thermal === 'nominal'
  ) {
    return { state: 'headroom', reason: 'headroom' }
  }
  return host.cpuBusyPct === null
    ? { state: 'unknown', reason: 'incomplete' }
    : { state: 'steady', reason: 'steady' }
}

export const governorTiming = { cadence: 1000, rise: 12000, fall: 5000, cooldown: 10000 }

/** Admission only reads state. Sampling, timer evaluation and queue wakeups are independent of completions. */
export class ConcurrencyGovernor {
  private timer?: ReturnType<typeof setTimeout>
  private tick?: () => void
  private latest?: ResourceTelemetrySnapshot
  private status: GovernorState
  private eligibleSince?: number
  private lastTick?: number
  private nextStep = 0
  private readonly config: Config
  private readonly timing: typeof governorTiming

  constructor(config: Config, timing = governorTiming) {
    this.config = { ...config }
    this.timing = timing
    const { adaptive, minSlots, maxSlots } = config
    if (
      !Number.isSafeInteger(minSlots) ||
      !Number.isSafeInteger(maxSlots) ||
      minSlots < 1 ||
      maxSlots < minSlots
    ) {
      throw new RangeError('Invalid worker slot bounds')
    }
    this.status = {
      effectiveLimit: adaptive ? Math.max(minSlots, Math.ceil(maxSlots * 0.75)) : maxSlots,
      configuredMax: maxSlots,
      policyMode: adaptive ? 'adaptive' : 'static',
      pressureState: adaptive ? 'unknown' : 'off',
      lastDecisionReason: adaptive ? 'waiting' : 'fixed',
      holdRemainingMs: 0,
      queueDepth: 0
    }
  }

  get state(): Readonly<GovernorState> {
    return this.status
  }

  updateBounds(bounds: Pick<Config, 'minSlots' | 'maxSlots'>) {
    const { minSlots, maxSlots } = bounds
    this.config.minSlots = minSlots
    this.config.maxSlots = maxSlots
    const current = this.config.adaptive ? this.status.effectiveLimit : maxSlots
    this.status = {
      ...this.status,
      configuredMax: maxSlots,
      effectiveLimit: Math.max(minSlots, Math.min(maxSlots, current))
    }
  }

  observe(sample: ResourceTelemetrySnapshot) {
    this.latest = sample
    this.schedule()
  }

  private schedule() {
    if (this.tick && !this.timer) {
      this.timer = setTimeout(this.tick, this.timing.cadence)
      this.timer.unref?.()
    }
  }

  start(depth: (now: number) => number, onChange: () => void, clock = Date.now) {
    if (this.tick || !this.config.adaptive) {
      return
    }
    this.tick = () => {
      const before = this.state.effectiveLimit
      const now = clock()
      this.evaluate(now, depth(now))
      this.timer = undefined
      // Only a fresh sample can sustain a hold. Stop once it expires until telemetry resumes.
      if (this.state.lastDecisionReason !== 'waiting') {
        this.schedule()
      }
      if (this.state.effectiveLimit !== before) {
        onChange()
      }
    }
    this.schedule()
  }

  stop() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.tick = undefined
  }

  private evaluate(now: number, queueDepth: number) {
    const { state, reason, batteryOnly } = classifyResourceTelemetry(this.latest, now)
    const { minSlots, maxSlots } = this.config
    const { cadence, rise, fall, cooldown } = this.timing
    const current = this.status.effectiveLimit
    const floor = batteryOnly ? Math.max(minSlots, Math.ceil(maxSlots / 2)) : minSlots
    const up = state === 'headroom' && queueDepth > 0 && current < maxSlots
    const down = (state === 'pressure' || state === 'urgent') && current > floor
    // Never credit an unobserved interval after sleep or an event loop stall.
    if (
      this.lastTick === undefined ||
      now < this.lastTick ||
      now - this.lastTick > 2 * cadence ||
      this.status.pressureState !== state ||
      (!up && !down)
    ) {
      this.eligibleSince = undefined
    }
    if (this.lastTick !== undefined && now < this.lastTick) {
      this.nextStep = now + cooldown
    }
    this.lastTick = now
    let remaining = 0
    let effectiveLimit = current
    let lastDecisionReason = reason
    if (up || down) {
      this.eligibleSince ??= now
      const hold = up ? rise : state === 'urgent' ? 0 : fall
      remaining = Math.max(this.eligibleSince + hold, this.nextStep) - now
      if (remaining <= 0) {
        effectiveLimit += up ? 1 : -1
        this.nextStep = now + cooldown
        this.eligibleSince = undefined
        remaining = cooldown
      }
    } else if (state === 'headroom') {
      lastDecisionReason = current === maxSlots ? 'maximum' : 'idle'
    }
    this.status = {
      ...this.status,
      effectiveLimit,
      pressureState: state,
      holdRemainingMs: remaining,
      lastDecisionReason,
      queueDepth
    }
  }
}

import type {
  ResourcesProvider,
  ResourcesSlots,
  ResourcesSnapshot
} from '../../shared/orchestration/resources-snapshot'

const NONE = '—'

function percent(value: number | null): string {
  return value === null ? NONE : `${Math.round(value)}%`
}

function gib(mib: number | null): string {
  return mib === null ? NONE : `${(mib / 1024).toFixed(1)} GiB`
}

/** "45s", "12m", "2h 5m": how far `at` is from `now`, never negative. */
export function formatSpan(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) {
    return `${seconds}s`
  }
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) {
    return `${minutes}m`
  }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours}h ${rest}m` : `${hours}h`
}

function hostLines({ host, timestamp }: ResourcesSnapshot): string[] {
  const age = formatSpan(timestamp - host.sampledAtMs)
  const disk =
    host.diskFreeGiB === null
      ? NONE
      : host.diskTotalGiB === null
        ? `${host.diskFreeGiB.toFixed(1)} GiB free`
        : `${host.diskFreeGiB.toFixed(1)} GiB free of ${host.diskTotalGiB.toFixed(1)} GiB`
  return [
    `Host      ${host.source} sampler · sampled ${age} ago${host.stale ? ' · stale' : ''}`,
    `CPU       ${percent(host.cpuBusyPct)} busy · ${percent(host.foregroundHeadroomPct)} foreground headroom · ${host.threads} threads`,
    `Memory    ${gib(host.ramUsedMiB)} used of ${gib(host.ramTotalMiB)} · pressure ${host.memoryPressure} · swap ${gib(host.swapUsedMiB)}`,
    `Disk      ${disk}`
  ]
}

function powerLine({ power }: ResourcesSnapshot): string {
  const source = power.source === 'ac' ? 'AC' : power.source
  const lowPower = power.lowPowerMode === null ? NONE : power.lowPowerMode ? 'on' : 'off'
  const left =
    power.remainingMinutes === null ? '' : ` · ${formatSpan(power.remainingMinutes * 60_000)} left`
  return `Power     ${source} · ${percent(power.chargePct)}${left} · low power ${lowPower} · thermal ${power.thermal} · policy ${power.policyMode}`
}

function slotLines(slots: ResourcesSlots | null): string[] {
  if (!slots) {
    return ['Slots     unavailable on this host']
  }
  const { governor } = slots
  const hold =
    governor.holdRemainingMs > 0 ? ` · next step in ${formatSpan(governor.holdRemainingMs)}` : ''
  const lines = [
    `Slots     ${slots.activeWorkers} of ${slots.targetSlots} in use · ${slots.available} available · max ${slots.maxActiveWorkers} · ${slots.perAgentCap} per agent · ${slots.queueDepth} queued`,
    `Governor  ${governor.policyMode} · ${governor.pressureState} · ${governor.lastDecisionReason}${hold}`
  ]
  for (const agent of slots.agents) {
    lines.push(`  ${agent.name || NONE}  ${agent.running} running · ${agent.available} available`)
  }
  return lines
}

function providerLine(provider: ResourcesProvider, now: number): string {
  const used = provider.usedPercent === null ? 'no usage reading' : `${provider.usedPercent}% used`
  const { cooldown } = provider
  if (!cooldown) {
    return `  ${provider.name}  ${used} · ready`
  }
  const reset =
    cooldown.resetsAt === null ? '' : ` · quota resets in ${formatSpan(cooldown.resetsAt - now)}`
  return `  ${provider.name}  ${used} · cooling down (${cooldown.reason}) for ${formatSpan(cooldown.until - now)}${reset}`
}

/** One screen: host, power, slot budget, then each account's readiness. */
export function formatResourcesSnapshot(snapshot: ResourcesSnapshot): string {
  const lines = [...hostLines(snapshot), powerLine(snapshot), ...slotLines(snapshot.slots)]
  lines.push(snapshot.providers.length ? 'Accounts' : 'Accounts  no usage readings or cooldowns')
  for (const provider of snapshot.providers) {
    lines.push(providerLine(provider, snapshot.timestamp))
  }
  if (snapshot.recentFailover) {
    lines.push(
      `Failover  last switched away from ${snapshot.recentFailover.from} ${formatSpan(snapshot.timestamp - snapshot.recentFailover.at)} ago`
    )
  }
  return lines.join('\n')
}

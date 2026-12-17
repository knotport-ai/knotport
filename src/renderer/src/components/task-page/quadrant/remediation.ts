import type { Translate } from '@/i18n/use-translate'
import type { Frame } from '../../../../../shared/orchestration/scheduler'
import type { ResourceTelemetrySnapshot } from '../../../../../shared/orchestration/resource-telemetry'
import type { TaskGuard } from './schedule'

export type PowerState =
  | { source: 'ac'; percent?: number | null }
  | { source: 'battery'; percent: number | null; mode: string }
  | { source: 'unknown' }

export type ResourcePool = {
  power: PowerState
  cpu: number | null
  ram: number | null
  disk: number | null
  headroom: number | null
  threads: number
  governor?: Frame['pool']['governor']
  source?: 'Native' | 'Fallback' | 'Unavailable'
  telemetry?: ResourceTelemetrySnapshot
  quotas?: { name: string; usedPercent: number }[]
  active?: number
  providers: { name: string; active: number }[]
}

// Only filter display values. Pressure and capacity decisions always see the raw sample.
export function resourcePool(
  sample?: ResourceTelemetrySnapshot,
  previous?: ResourcePool
): ResourcePool {
  const host = sample?.host,
    power = sample?.power
  const smooth = (value: number | null, last?: number | null) => {
    if (
      value == null ||
      last == null ||
      !sample ||
      sample.stale ||
      previous?.telemetry?.stale ||
      previous?.telemetry?.source !== sample.source
    ) {
      return value
    }
    return last + 0.3 * (value - last)
  }
  return {
    telemetry: sample,
    source: sample?.source === 'native' ? 'Native' : sample ? 'Fallback' : 'Unavailable',
    cpu: smooth(host?.cpuBusyPct ?? null, previous?.cpu),
    headroom: smooth(host?.foregroundHeadroomPct ?? null, previous?.headroom),
    ram: smooth(
      host?.ramTotalMiB && host.ramUsedMiB != null
        ? (100 * host.ramUsedMiB) / host.ramTotalMiB
        : null,
      previous?.ram
    ),
    disk: smooth(
      host?.diskTotalGiB && host.diskFreeGiB != null
        ? 100 * (1 - host.diskFreeGiB / host.diskTotalGiB)
        : null,
      previous?.disk
    ),
    power:
      power?.source === 'battery'
        ? { source: 'battery', percent: power.chargePct, mode: power.policyMode }
        : power?.source === 'ac'
          ? { source: 'ac', percent: power.chargePct }
          : { source: 'unknown' },
    threads: 0,
    providers: []
  }
}

export function workerUsage(frame?: Frame) {
  return {
    threads: frame?.pool.hostThreads ?? frame?.pool.capacity ?? 0,
    governor: frame?.pool.governor,
    active: frame?.active,
    quotas: frame?.quotas,
    providers:
      frame?.slots.map((slot) => ({
        name: slot.name,
        active: slot.running
      })) ?? []
  }
}

export type RemediationStep = {
  name: string
  description: string
}

export type OpsEvent = {
  time: number
  message: string
}

export type Recovery = {
  phase: 'monitoring' | 'protect' | 'clean' | 'yield' | 'verify' | 'recovered'
  threads: number
  events: OpsEvent[]
  yielded: string[]
}

export function recoverySteps(t: Translate) {
  return {
    protect: {
      name: t('settings.orchestration.protect', 'Protect foreground'),
      description: t('settings.orchestration.protectHelp', 'Halve the number of build threads.')
    },
    clean: {
      name: t('settings.orchestration.clean', 'Reclaim space'),
      description: t(
        'settings.orchestration.cleanHelp',
        'Clear stale caches, merged worktrees and orphaned locks.'
      )
    },
    yield: {
      name: t('settings.orchestration.checkpoint', 'Checkpoint'),
      description: t(
        'settings.orchestration.checkpointHelp',
        'Yield concurrent work at a safe point. Keep critical tasks running.'
      )
    },
    verify: {
      name: t('settings.orchestration.resume', 'Verify & resume'),
      description: t(
        'settings.orchestration.resumeHelp',
        'Check headroom, resume work and add one thread at a time.'
      )
    }
  } satisfies Record<string, RemediationStep>
}

export const initialRecovery: Recovery = {
  phase: 'monitoring',
  threads: 8,
  events: [],
  yielded: []
}

export function isRecovering({ phase }: Recovery) {
  return phase !== 'monitoring' && phase !== 'recovered'
}

// A simulated sample stream. Recovery and queue state never call host maintenance APIs.
export function samplePool(
  state: Recovery,
  now: number,
  guards: readonly TaskGuard[]
): ResourcePool & { cpu: number; headroom: number; ram: number; disk: number } {
  const { phase, threads, yielded } = state
  const pressure = phase === 'protect' || phase === 'clean'
  const cpu = Math.round(
    (pressure ? (phase === 'protect' ? 92 : 78) : 28 + 3 * threads) + 3 * Math.sin(now / 3000)
  )
  const running = guards.filter(
    (task) => task.quadrant === 1 || (task.quadrant === 3 && !yielded.includes(task.key))
  )
  return {
    power: { source: 'ac' },
    cpu,
    headroom: 100 - cpu,
    threads,
    ram: Math.round((pressure ? 88 : 62) + 2 * Math.cos(now / 4400)),
    disk: pressure ? 91 : state.phase === 'monitoring' ? 72 : 66,
    providers: [...new Set(guards.map((task) => task.provider))].map((name) => ({
      name,
      active: running.filter((task) => task.provider === name).length
    }))
  }
}

export function advanceRecovery(
  state: Recovery,
  now: number,
  guards: readonly TaskGuard[]
): Recovery {
  const transition = (
    phase: Recovery['phase'],
    message: string,
    threads = state.threads,
    yielded = state.yielded
  ): Recovery => ({
    phase,
    threads,
    yielded,
    events: [{ time: now, message }, ...state.events].slice(0, 20)
  })
  switch (state.phase) {
    case 'monitoring':
    case 'recovered':
      return transition(
        'protect',
        'CPU pressure detected. Background builds limited to 4 threads.',
        4
      )
    case 'protect':
      return transition(
        'clean',
        'Pruned stale caches and merged worktrees. Checked orphan processes and locks.'
      )
    case 'clean': {
      const yielded = guards.filter((task) => task.quadrant === 3).map((task) => task.key)
      return transition(
        'yield',
        yielded.length
          ? `Checkpointed ${yielded.length} concurrent task${yielded.length === 1 ? '' : 's'}. Critical path and active locks preserved.`
          : 'No concurrent tasks to yield. Critical path preserved.',
        state.threads,
        yielded
      )
    }
    case 'yield':
      return transition(
        'verify',
        'Headroom restored. Resumed checkpoints and started gradual ramp-up.',
        5,
        []
      )
    case 'verify':
      return state.threads >= 7
        ? transition('recovered', 'Recovery verified. All 8 build threads available.', 8)
        : transition(
            'verify',
            `Headroom stable. Increased to ${state.threads + 1} build threads.`,
            state.threads + 1
          )
  }
}

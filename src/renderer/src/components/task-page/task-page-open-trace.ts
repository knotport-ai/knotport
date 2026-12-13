import type {
  RendererTraceSpanAttributes,
  RendererTraceSpanEvent,
  RendererTraceSpanPayload
} from '../../../../shared/diagnostics/renderer-trace-span'

export type TasksOpenPhase =
  | 'click'
  | 'chunk'
  | 'mount'
  | 'first_cached_row'
  | 'network_settled'
  | 'pr_checks_hydrated'

type ActiveTasksOpenTrace = {
  id: number
  startedAt: number
  lastPhase: TasksOpenPhase
  phases: Partial<Record<TasksOpenPhase, number>>
  events: RendererTraceSpanEvent[]
  attributes: RendererTraceSpanAttributes
  flushed: boolean
  settleTimer: ReturnType<typeof setTimeout> | null
}

let nextTraceId = 1
let activeTrace: ActiveTasksOpenTrace | null = null
let chunkLoadedAlready = false

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function safeMark(name: string): void {
  if (typeof performance === 'undefined' || typeof performance.mark !== 'function') {
    return
  }
  try {
    performance.mark(name)
  } catch {
    // Ignore unsupported performance API environments.
  }
}

function safeMeasure(name: string, startMark: string, endMark: string): void {
  if (typeof performance === 'undefined' || typeof performance.measure !== 'function') {
    return
  }
  try {
    performance.measure(name, startMark, endMark)
  } catch {
    // Ignore missing marks if cleared externally.
  }
}

export function emitRendererTraceSpan(payload: RendererTraceSpanPayload): void {
  try {
    if (typeof window === 'undefined') {
      return
    }
    const result = window.api?.diagnostics?.recordTraceSpan?.(payload)
    if (result && typeof result.catch === 'function') {
      void result.catch(() => {})
    }
  } catch {
    // Diagnostics must never throw into UI flows.
  }
}

function clearTraceTimer(trace: ActiveTasksOpenTrace): void {
  if (trace.settleTimer !== null) {
    clearTimeout(trace.settleTimer)
    trace.settleTimer = null
  }
}

function flushActiveTrace(trace: ActiveTasksOpenTrace, reason: string): void {
  if (trace.flushed) {
    return
  }
  trace.flushed = true
  clearTraceTimer(trace)
  const durationMs = Math.max(0, Math.round((nowMs() - trace.startedAt) * 100) / 100)
  const phaseDurations: RendererTraceSpanAttributes = {}
  for (const [phase, offset] of Object.entries(trace.phases)) {
    if (typeof offset === 'number') {
      phaseDurations[`phase.${phase}.ms`] = offset
    }
  }
  emitRendererTraceSpan({
    name: 'tasks.open',
    durationMs,
    attributes: {
      ...trace.attributes,
      ...phaseDurations,
      flushReason: reason
    },
    events: trace.events
  })
  if (activeTrace === trace) {
    activeTrace = null
  }
}

function recordPhase(
  trace: ActiveTasksOpenTrace,
  phase: TasksOpenPhase,
  attributes?: RendererTraceSpanAttributes
): number {
  const offsetMs = Math.max(0, Math.round((nowMs() - trace.startedAt) * 100) / 100)
  if (trace.phases[phase] === undefined) {
    trace.phases[phase] = offsetMs
    const markName = `tasks.open:${phase}`
    safeMark(markName)
    if (phase !== 'click') {
      safeMeasure(
        `tasks.open:${trace.lastPhase}_to_${phase}`,
        `tasks.open:${trace.lastPhase}`,
        markName
      )
      safeMeasure(`tasks.open:click_to_${phase}`, 'tasks.open:click', markName)
    }
    trace.lastPhase = phase
    trace.events.push({
      name: `tasks.open.${phase}`,
      offsetMs,
      ...(attributes ? { attributes } : {})
    })
  }
  if (attributes) {
    Object.assign(trace.attributes, attributes)
  }
  return offsetMs
}

export function beginTasksOpenTrace(options?: {
  warm?: boolean
  repoCount?: number
  source?: string
}): number {
  if (activeTrace && !activeTrace.flushed) {
    flushActiveTrace(activeTrace, 'superseded')
  }
  const id = nextTraceId++
  const trace: ActiveTasksOpenTrace = {
    id,
    startedAt: nowMs(),
    lastPhase: 'click',
    phases: {},
    events: [],
    attributes: {
      warmSwitch: options?.warm === true,
      chunkPrefetched: chunkLoadedAlready,
      ...(typeof options?.repoCount === 'number' ? { repoCount: options.repoCount } : {}),
      ...(options?.source ? { taskSource: options.source } : {})
    },
    flushed: false,
    settleTimer: null
  }
  activeTrace = trace
  recordPhase(trace, 'click')
  if (chunkLoadedAlready) {
    recordPhase(trace, 'chunk', { chunkPrefetched: true })
  }
  return id
}

export function markTasksOpenChunkLoaded(options?: { prefetched?: boolean }): void {
  chunkLoadedAlready = true
  const trace = activeTrace
  if (!trace || trace.flushed) {
    return
  }
  recordPhase(trace, 'chunk', {
    chunkPrefetched: options?.prefetched === true
  })
}

export function markTasksOpenMounted(options?: {
  warm?: boolean
  repoCount?: number
  cachedRowCount?: number
}): void {
  const trace = activeTrace
  if (!trace || trace.flushed) {
    return
  }
  recordPhase(trace, 'mount', {
    warmSwitch: options?.warm === true,
    ...(typeof options?.repoCount === 'number' ? { repoCount: options.repoCount } : {})
  })
  if (options?.warm === true) {
    const cachedRowCount = options.cachedRowCount ?? 0
    if (cachedRowCount > 0) {
      recordPhase(trace, 'first_cached_row', {
        cachedRowCount,
        cacheHit: true
      })
    }
    flushActiveTrace(trace, 'warm_visible')
  }
}

export function markTasksOpenFirstCachedRow(options: {
  cachedRowCount: number
  repoCount: number
  cacheHit: boolean
}): void {
  const trace = activeTrace
  if (!trace || trace.flushed) {
    return
  }
  recordPhase(trace, 'first_cached_row', {
    cachedRowCount: options.cachedRowCount,
    repoCount: options.repoCount,
    cacheHit: options.cacheHit
  })
}

export function markTasksOpenNetworkSettled(options: {
  rowCount: number
  repoCount: number
  cacheHit: boolean
  expectPRChecks: boolean
}): void {
  const trace = activeTrace
  if (!trace || trace.flushed) {
    return
  }
  recordPhase(trace, 'network_settled', {
    networkRowCount: options.rowCount,
    repoCount: options.repoCount,
    cacheHit: options.cacheHit
  })
  if (!options.expectPRChecks) {
    recordPhase(trace, 'pr_checks_hydrated', { prChecksHydratedCount: 0 })
    flushActiveTrace(trace, 'network_settled')
    return
  }
  clearTraceTimer(trace)
  trace.settleTimer = setTimeout(() => {
    flushActiveTrace(trace, 'pr_checks_timeout')
  }, 4_000)
}

export function markTasksOpenPRChecksHydrated(options: { hydratedCount: number }): void {
  const trace = activeTrace
  if (!trace || trace.flushed) {
    return
  }
  recordPhase(trace, 'pr_checks_hydrated', {
    prChecksHydratedCount: options.hydratedCount
  })
  if (trace.phases.network_settled !== undefined) {
    flushActiveTrace(trace, 'pr_checks_hydrated')
  }
}

export function recordGitHubRendererSpan(
  name: 'github.listWorkItems' | 'github.fetchPRChecks',
  durationMs: number,
  attributes: RendererTraceSpanAttributes
): void {
  emitRendererTraceSpan({
    name,
    durationMs: Math.max(0, Math.round(durationMs * 100) / 100),
    attributes
  })
}

export function resetTasksOpenTraceForTests(): void {
  if (activeTrace) {
    clearTraceTimer(activeTrace)
    activeTrace = null
  }
  chunkLoadedAlready = false
}

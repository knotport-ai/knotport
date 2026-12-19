function median(values) {
  if (!values.length) {
    return 0
  }
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length / 2
  return Number.isInteger(mid) ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[Math.floor(mid)]
}

function percentile(values, p) {
  if (!values.length) {
    return 0
  }
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

/** Deterministic bootstrap 95% CI on percentage delta ((after - before) / before * 100). */
export function bootstrapPctDeltaCI(beforeValues, afterValues, iterations = 2000) {
  if (!beforeValues.length || !afterValues.length) {
    return { deltaPct: 0, ciLowPct: 0, ciHighPct: 0 }
  }
  const baseMed = median(beforeValues)
  const afterMed = median(afterValues)
  const deltaPct = baseMed > 0 ? ((afterMed - baseMed) / baseMed) * 100 : 0
  let seed = 0x1337c0de
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0x100000000
  }
  const deltas = []
  for (let i = 0; i < iterations; i += 1) {
    const bSample = Array.from(
      { length: beforeValues.length },
      () => beforeValues[Math.floor(rand() * beforeValues.length)]
    )
    const aSample = Array.from(
      { length: afterValues.length },
      () => afterValues[Math.floor(rand() * afterValues.length)]
    )
    const bM = median(bSample)
    const aM = median(aSample)
    deltas.push(bM > 0 ? ((aM - bM) / bM) * 100 : 0)
  }
  deltas.sort((a, b) => a - b)
  return {
    deltaPct: Number(deltaPct.toFixed(1)),
    ciLowPct: Number(deltas[Math.floor(0.025 * iterations)].toFixed(1)),
    ciHighPct: Number(deltas[Math.floor(0.975 * iterations)].toFixed(1))
  }
}

export function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

/** Evaluates quantitative pass/fail gates for built-in browser idle tab sleep. */
export function evaluateTrackAGates({
  baselineRuns,
  budgetRuns,
  pressureRuns,
  parityRuns,
  revisitUrgentRuns,
  tabCount = 10,
  budgetCap = 3
}) {
  const gates = []
  const push = (name, severity, passed, actual, criterion) =>
    gates.push({ name, severity, passed: Boolean(passed), actual, criterion })

  // 1. Exclusions (pinned, audio, form, plus extra controls) 100% live across budget + pressure runs.
  const allActiveRuns = [...budgetRuns, ...pressureRuns]
  const falseDiscards = allActiveRuns.reduce((sum, run) => sum + (run.protectedLostCount ?? 0), 0)
  push(
    'Protected exclusions (pinned, audio, form, controls)',
    'hard',
    allActiveRuns.length > 0 && falseDiscards === 0,
    `${falseDiscards} false discards across ${allActiveRuns.length} runs`,
    '0 false discards (100% live)'
  )

  // 2. Eviction correctness on A-budget.
  const maxUnprotectedLive = Math.max(
    ...budgetRuns.map((r) => r.t1UnprotectedLiveGuests ?? Number.POSITIVE_INFINITY)
  )
  const maxTotalLive = Math.max(
    ...budgetRuns.map((r) => r.t1?.liveGuestCount ?? Number.POSITIVE_INFINITY)
  )
  const protectedCount = budgetRuns[0]?.protectedCount ?? 3
  push(
    'A-budget eviction cap',
    'hard',
    budgetRuns.length > 0 &&
      maxUnprotectedLive <= budgetCap &&
      maxTotalLive <= budgetCap + protectedCount,
    `unprotected=${maxUnprotectedLive}, total=${maxTotalLive}`,
    `unprotected <= ${budgetCap}, total <= ${budgetCap + protectedCount}`
  )

  // 3. Process reduction (browser guest renderer PIDs).
  const basePids = baselineRuns.map((r) => r.t1.liveGuestPidCount)
  const budgetPids = budgetRuns.map((r) => r.t1.liveGuestPidCount)
  const pidDelta = bootstrapPctDeltaCI(basePids, budgetPids)
  const minPidReductionPct = tabCount >= 15 ? 50 : 40
  push(
    'Browser guest renderer PID reduction',
    'hard',
    pidDelta.deltaPct <= -minPidReductionPct,
    `${median(basePids)} -> ${median(budgetPids)} (${pidDelta.deltaPct}%)`,
    `>= ${minPidReductionPct}% reduction`
  )

  // 4. Memory footprint (OS private footprint & RSS).
  const basePriv = baselineRuns.map((r) => r.t1.buckets.browserGuests.privateBytes)
  const budgetPriv = budgetRuns.map((r) => r.t1.buckets.browserGuests.privateBytes)
  const privDelta = bootstrapPctDeltaCI(basePriv, budgetPriv)
  const baseRss = baselineRuns.map((r) => r.t1.buckets.browserGuests.rssBytes)
  const budgetRss = budgetRuns.map((r) => r.t1.buckets.browserGuests.rssBytes)
  const rssDelta = bootstrapPctDeltaCI(baseRss, budgetRss)
  const minMemReductionPct = tabCount >= 15 ? 55 : 45
  push(
    'browserGuests OS private footprint reduction',
    'hard',
    privDelta.deltaPct <= -minMemReductionPct && privDelta.ciHighPct < -35,
    `${formatMiB(median(basePriv))} -> ${formatMiB(median(budgetPriv))} (${privDelta.deltaPct}%, 95% CI [${privDelta.ciLowPct}%, ${privDelta.ciHighPct}%])`,
    `>= ${minMemReductionPct}% reduction, 95% CI upper < -35%`
  )
  push(
    'browserGuests OS RSS reduction',
    'hard',
    rssDelta.deltaPct <= -minMemReductionPct && rssDelta.ciHighPct < -35,
    `${formatMiB(median(baseRss))} -> ${formatMiB(median(budgetRss))} (${rssDelta.deltaPct}%, 95% CI [${rssDelta.ciLowPct}%, ${rssDelta.ciHighPct}%])`,
    `>= ${minMemReductionPct}% reduction, 95% CI upper < -35%`
  )

  // 5. Pressure arm (moderate drains all unprotected guests to 0).
  const maxPressureUnprotected = Math.max(
    ...pressureRuns.map((r) => r.t1UnprotectedLiveGuests ?? Number.POSITIVE_INFINITY)
  )
  push(
    'A-pressure moderate drain',
    'hard',
    pressureRuns.length > 0 && maxPressureUnprotected === 0,
    `${maxPressureUnprotected} unprotected live remaining`,
    '0 unprotected live remaining'
  )

  // 6. Revisit-cap > 15 under critical pressure.
  const revisitPassed =
    revisitUrgentRuns.length > 0 &&
    revisitUrgentRuns.every((r) => r.revisitUrgentDiscarded === true)
  push(
    'Revisits > 15 critical urgent discard',
    'hard',
    revisitPassed,
    `${revisitUrgentRuns.filter((r) => r.revisitUrgentDiscarded).length}/${revisitUrgentRuns.length} discarded`,
    '100% discarded under critical pressure'
  )

  // 7. Scroll & History restore on wake (t2).
  const wakeRuns = [...budgetRuns, ...pressureRuns].filter((r) => r.t2Wake)
  const scrollAndHistoryOk =
    wakeRuns.length > 0 &&
    wakeRuns.every(
      (r) => Math.abs((r.t2Wake.scrollTop ?? -1) - 7345) <= 2 && (r.t2Wake.historyLength ?? 0) >= 2
    )
  const sampleWake = wakeRuns[0]?.t2Wake
  push(
    'Scroll & history restoration on wake',
    'hard',
    scrollAndHistoryOk,
    sampleWake
      ? `scrollTop=${sampleWake.scrollTop}, history.length=${sampleWake.historyLength}`
      : 'no wake samples',
    'scrollTop === 7345 ± 2 px and history.length >= 2'
  )

  // 8. Wake placeholder latency (p95 <= 50 ms) & load-commit latency (p95 <= 450 ms, soft).
  const placeholderLatencies = wakeRuns
    .map((r) => r.t2Wake.placeholderVisibleMs)
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
  const loadCommitLatencies = wakeRuns
    .map((r) => r.t2Wake.loadCommitMs)
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
  const placeholderP95 = percentile(placeholderLatencies, 95)
  const loadCommitP95 = percentile(loadCommitLatencies, 95)
  push(
    'Wake placeholder visibility latency',
    'hard',
    placeholderLatencies.length > 0 && placeholderP95 <= 50,
    `p50=${median(placeholderLatencies).toFixed(1)} ms, p95=${placeholderP95.toFixed(1)} ms`,
    'p95 <= 50 ms (zero blank frames)'
  )
  push(
    'Wake local fixture load-commit latency',
    'soft',
    loadCommitLatencies.length > 0 && loadCommitP95 <= 450,
    `p50=${median(loadCommitLatencies).toFixed(1)} ms, p95=${loadCommitP95.toFixed(1)} ms`,
    'p95 <= 450 ms (soft gate)'
  )

  // 9. Reversibility parity (A-idle-parity maxHiddenLive=0 vs baseline).
  if (parityRuns.length > 0 && baselineRuns.length > 0) {
    const parityPriv = parityRuns.map((r) => r.t1.buckets.browserGuests.privateBytes)
    const parityPids = parityRuns.map((r) => r.t1.liveGuestPidCount)
    const parityPrivDelta = bootstrapPctDeltaCI(basePriv, parityPriv)
    const parityPidDelta = bootstrapPctDeltaCI(basePids, parityPids)
    const privOk =
      Math.abs(parityPrivDelta.deltaPct) <= 5 ||
      (parityPrivDelta.ciLowPct <= 0 && parityPrivDelta.ciHighPct >= 0)
    const pidOk = Math.abs(parityPidDelta.deltaPct) <= 5
    push(
      'Reversibility parity (maxHiddenLive=0 vs baseline)',
      'hard',
      privOk && pidOk,
      `PIDs Δ=${parityPidDelta.deltaPct}%, private Δ=${parityPrivDelta.deltaPct}% (95% CI [${parityPrivDelta.ciLowPct}%, ${parityPrivDelta.ciHighPct}%])`,
      'within ±5% or 95% CI includes 0'
    )
  }

  const hardFailures = gates.filter((g) => g.severity === 'hard' && !g.passed)
  return {
    passed: hardFailures.length === 0,
    hardFailures,
    gates,
    summary: {
      baseline: {
        reps: baselineRuns.length,
        medianGuestPids: median(basePids),
        medianGuestPrivateBytes: median(basePriv),
        medianGuestRssBytes: median(baseRss)
      },
      budget: {
        reps: budgetRuns.length,
        medianGuestPids: median(budgetPids),
        medianGuestPrivateBytes: median(budgetPriv),
        medianGuestRssBytes: median(budgetRss),
        pidDelta,
        privateDelta: privDelta,
        rssDelta
      },
      pressure: {
        reps: pressureRuns.length,
        medianGuestPids: median(pressureRuns.map((r) => r.t1.liveGuestPidCount)),
        medianGuestPrivateBytes: median(
          pressureRuns.map((r) => r.t1.buckets.browserGuests.privateBytes)
        ),
        medianGuestRssBytes: median(pressureRuns.map((r) => r.t1.buckets.browserGuests.rssBytes))
      },
      parity: {
        reps: parityRuns.length,
        medianGuestPids: median(parityRuns.map((r) => r.t1.liveGuestPidCount)),
        medianGuestPrivateBytes: median(
          parityRuns.map((r) => r.t1.buckets.browserGuests.privateBytes)
        )
      }
    }
  }
}

export function renderMarkdownReport(report) {
  const lines = [
    '# Built-In Browser Idle Tab Sleep Benchmark Report',
    '',
    `- **Commit:** \`${report.commit}\``,
    `- **Date:** ${report.generatedAt}`,
    `- **Scenario:** ${report.config.tabs} browser tabs across 3 worktrees (7 unprotected heavy [incl. scroll=7345 + history], 1 pinned, 1 audio, 1 form; budget cap = ${report.config.budgetCap})`,
    `- **ABBA Repetitions:** ${report.config.reps} per arm (footprint source: \`${report.footprintSource}\`)`,
    `- **Overall Hard Gates:** **${report.evaluation.passed ? 'PASS' : 'FAIL'}**`,
    '',
    '## Before vs After Summary',
    '',
    '| Arm | Live Guest PIDs (median) | `browserGuests` Private Footprint (median) | `browserGuests` RSS (median) | Notes |',
    '|---|---:|---:|---:|---|',
    `| \`baseline\` (\`maxHiddenLive=0\`) | ${report.evaluation.summary.baseline.medianGuestPids} | ${formatMiB(report.evaluation.summary.baseline.medianGuestPrivateBytes)} | ${formatMiB(report.evaluation.summary.baseline.medianGuestRssBytes)} | Legacy time-only parity |`,
    `| \`A-budget\` (\`maxHiddenLive=${report.config.budgetCap}\`) | ${report.evaluation.summary.budget.medianGuestPids} (${report.evaluation.summary.budget.pidDelta.deltaPct}%) | ${formatMiB(report.evaluation.summary.budget.medianGuestPrivateBytes)} (${report.evaluation.summary.budget.privateDelta.deltaPct}%) | ${formatMiB(report.evaluation.summary.budget.medianGuestRssBytes)} (${report.evaluation.summary.budget.rssDelta.deltaPct}%) | 95% CI [${report.evaluation.summary.budget.privateDelta.ciLowPct}%, ${report.evaluation.summary.budget.privateDelta.ciHighPct}%] |`,
    `| \`A-pressure\` (\`moderate\`) | ${report.evaluation.summary.pressure.medianGuestPids} | ${formatMiB(report.evaluation.summary.pressure.medianGuestPrivateBytes)} | ${formatMiB(report.evaluation.summary.pressure.medianGuestRssBytes)} | 0 unprotected remaining |`,
    `| \`A-idle-parity\` (\`maxHiddenLive=0\`) | ${report.evaluation.summary.parity.medianGuestPids} | ${formatMiB(report.evaluation.summary.parity.medianGuestPrivateBytes)} | — | Reversibility check |`,
    '',
    '## Benchmark Gates',
    '',
    '| Gate | Severity | Result | Measured | Criterion |',
    '|---|---|---|---|---|'
  ]
  for (const gate of report.evaluation.gates) {
    lines.push(
      `| ${gate.name} | ${gate.severity.toUpperCase()} | **${gate.passed ? 'PASS' : 'FAIL'}** | ${gate.actual} | ${gate.criterion} |`
    )
  }
  lines.push('')
  return lines.join('\n')
}

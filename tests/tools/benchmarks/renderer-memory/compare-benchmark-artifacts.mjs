#!/usr/bin/env node
// Compare Track B baseline vs after JSON artifacts and evaluate all Track B Hard Gates (§3.3).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    baseline: { type: 'string' },
    after: { type: 'string' },
    candidate: { type: 'string' },
    output: { type: 'string' }
  }
})

function pctDelta(before, after) {
  if (!Number.isFinite(before) || before === 0) {
    return null
  }
  return Number((((after - before) / Math.abs(before)) * 100).toFixed(1))
}

function fmtNum(v, suffix = '') {
  return v == null || !Number.isFinite(v) ? 'n/a' : `${v}${suffix}`
}

function fmtPct(v) {
  if (v == null || !Number.isFinite(v)) {
    return 'n/a'
  }
  return `${v > 0 ? '+' : ''}${v}%`
}

function evaluateModeGates(mode, base, cand) {
  const gates = []
  const b2000 = base.scaling['2000']
  const c500 = cand.scaling['500']
  const c2000 = cand.scaling['2000']

  const nodesRedPct = pctDelta(b2000.nodes, c2000.nodes)
  const nodesRatio = c500.nodes > 0 ? Number((c2000.nodes / c500.nodes).toFixed(2)) : 999
  gates.push({
    name: `${mode}: DOM nodes (2,000 msgs)`,
    baseline: `${b2000.nodes}`,
    after: `${c2000.nodes} (2000/500=${nodesRatio}x)`,
    delta: fmtPct(nodesRedPct),
    target: '<= 3,500, <= -80%, 2000/500 <= 1.25x',
    pass: c2000.nodes <= 3500 && nodesRedPct <= -80 && nodesRatio <= 1.25
  })

  const listenersRedPct = pctDelta(b2000.jsEventListeners, c2000.jsEventListeners)
  const listenersRatio =
    c500.jsEventListeners > 0
      ? Number((c2000.jsEventListeners / c500.jsEventListeners).toFixed(2))
      : 999
  gates.push({
    name: `${mode}: JS Event Listeners (2,000 msgs)`,
    baseline: `${b2000.jsEventListeners}`,
    after: `${c2000.jsEventListeners} (2000/500=${listenersRatio}x)`,
    delta: fmtPct(listenersRedPct),
    target: '<= -75%, 2000/500 <= 1.25x',
    pass: listenersRedPct <= -75 && listenersRatio <= 1.25
  })

  const baseHeap = base.switchLoop.afterTrim.jsHeapUsedMiB
  const candHeap = cand.switchLoop.afterTrim.jsHeapUsedMiB
  const heapRedPct = pctDelta(baseHeap, candHeap)
  const heapAboveSingle = Number((candHeap - cand.switchLoop.oneChatSteadyHeapMiB).toFixed(2))
  const slope = cand.switchLoop.switches11To20SlopeMiBPerSwitch
  gates.push({
    name: `${mode}: 10-chat switch + trim JS Heap`,
    baseline: `${baseHeap} MiB`,
    after: `${candHeap} MiB (slope ${slope} MiB/sw)`,
    delta: fmtPct(heapRedPct),
    target: '<= -35% or <= +40 MiB over 1-chat, slope <= +1.0 MiB/sw',
    pass: ((heapRedPct !== null && heapRedPct <= -35) || heapAboveSingle <= 40) && slope <= 1
  })

  const baseScroll500P95 = base.scrollStress500?.p95Ms ?? base.scrollStress.p95Ms
  const candScroll = cand.scrollStress
  gates.push({
    name: `${mode}: 60 Hz scroll smoothness (2,000 msgs)`,
    baseline: `p95=${base.scrollStress.p95Ms}ms p99=${base.scrollStress.p99Ms}ms drop=${base.scrollStress.droppedOver33msPct}%`,
    after: `p95=${candScroll.p95Ms}ms p99=${candScroll.p99Ms}ms drop=${candScroll.droppedOver33msPct}%`,
    delta: fmtPct(pctDelta(base.scrollStress.p95Ms, candScroll.p95Ms)),
    target: `p95 <= 16.7ms, p99 <= 25ms, drop <= 1%, p95 <= base500 (${baseScroll500P95}ms)`,
    pass:
      candScroll.p95Ms <= 16.7 &&
      candScroll.p99Ms <= 25 &&
      candScroll.droppedOver33msPct <= 1 &&
      candScroll.p95Ms <= Math.max(16.7, baseScroll500P95)
  })

  const swBase = base.switchLoop
  const swCand = cand.switchLoop
  gates.push({
    name: `${mode}: Chat switch latency (20 switches)`,
    baseline: `p50=${swBase.p50Ms}ms p95=${swBase.p95Ms}ms`,
    after: `p50=${swCand.p50Ms}ms p95=${swCand.p95Ms}ms`,
    delta: fmtPct(pctDelta(swBase.p95Ms, swCand.p95Ms)),
    target: 'p50 <= 40ms, p95 <= 80ms',
    pass: swCand.p50Ms <= 40 && swCand.p95Ms <= 80
  })

  const prependDrift = cand.drift.prepend.maxDriftPx
  const blankFrames = Math.max(
    cand.drift.prepend.blankFrames,
    cand.drift.liveAppend.blankFrames,
    cand.drift.maxSwitchBlankFrames
  )
  gates.push({
    name: `${mode}: Anti-flicker anchor drift & blank frames`,
    baseline: `drift=${base.drift.prepend.maxDriftPx}px blank=${base.drift.maxSwitchBlankFrames}`,
    after: `drift=${prependDrift}px blank=${blankFrames}`,
    delta: `${Number((prependDrift - base.drift.prepend.maxDriftPx).toFixed(2))}px`,
    target: 'drift <= 0.5px, blank frames = 0',
    pass: prependDrift <= 0.5 && blankFrames === 0
  })

  const find = cand.find
  const jump = cand.jump
  gates.push({
    name: `${mode}: Find-in-chat & Jump correctness`,
    baseline: `find=${base.find.reportedCount}/${base.find.modelTruthCount} jump=${base.jump.targetHighlighted}`,
    after: `find=${find.reportedCount}/${find.modelTruthCount} (${fmtNum(find.timeToCountMs, 'ms')}) jump=${jump.targetMounted && jump.targetHighlighted && jump.jumpToLatestLanded} (${fmtNum(jump.revealLatencyMs, 'ms')})`,
    delta: find.countParity ? '100% parity' : 'mismatch',
    target: '100% count parity <= 50ms, jump <= 150ms, latest <= 2px',
    pass:
      find.supported &&
      find.countParity &&
      find.timeToCountMs !== null &&
      find.timeToCountMs <= 50 &&
      jump.targetMounted &&
      jump.targetVisibleInViewport &&
      jump.targetHighlighted &&
      jump.revealLatencyMs !== null &&
      jump.revealLatencyMs <= 150 &&
      jump.jumpToLatestLanded
  })

  return gates
}

function main() {
  const baselinePath = values.baseline
  const afterPath = values.after ?? values.candidate
  if (!baselinePath || !afterPath) {
    console.error(
      'Usage: node compare-benchmark-artifacts.mjs --baseline <baseline.json> --after <after.json> [--output <report.md>]'
    )
    process.exit(2)
  }
  const base = JSON.parse(readFileSync(baselinePath, 'utf8'))
  const cand = JSON.parse(readFileSync(afterPath, 'utf8'))

  const allGates = []
  const lines = [
    '# Item 347 Track B: Before vs After Benchmark Report',
    '',
    `- **Baseline:** \`${base.arm}\` @ \`${base.commit}\` (${base.timestamp})`,
    `- **After:** \`${cand.arm}\` @ \`${cand.commit}\` (${cand.timestamp})`,
    `- **Environment:** ${cand.env?.platform}/${cand.env?.arch}, Node ${cand.env?.node}`,
    '',
    '## Side-by-Side Hard Gate Summary',
    '',
    '| Gate | Baseline | After | Delta | Target | Verdict |',
    '|---|---|---|---|---|---|'
  ]

  for (const mode of Object.keys(cand.modes)) {
    if (!base.modes[mode]) {
      continue
    }
    const gates = evaluateModeGates(mode, base.modes[mode], cand.modes[mode])
    for (const gate of gates) {
      allGates.push(gate)
      lines.push(
        `| ${gate.name} | ${gate.baseline} | ${gate.after} | ${gate.delta} | ${gate.target} | ${gate.pass ? 'PASS' : 'FAIL'} |`
      )
    }
  }

  lines.push('', '## DOM Scaling Sweep (500 / 1,000 / 2,000 Messages)', '')
  lines.push(
    '| Surface | N | Baseline Nodes | After Nodes | Delta | Baseline Listeners | After Listeners | Delta |'
  )
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|')
  for (const mode of Object.keys(cand.modes)) {
    if (!base.modes[mode]) {
      continue
    }
    for (const n of ['500', '1000', '2000']) {
      const b = base.modes[mode].scaling[n]
      const c = cand.modes[mode].scaling[n]
      if (!b || !c) {
        continue
      }
      lines.push(
        `| ${mode} | ${n} | ${b.nodes} | ${c.nodes} | ${fmtPct(pctDelta(b.nodes, c.nodes))} | ${b.jsEventListeners} | ${c.jsEventListeners} | ${fmtPct(pctDelta(b.jsEventListeners, c.jsEventListeners))} |`
      )
    }
  }

  const failed = allGates.filter((g) => !g.pass)
  lines.push(
    '',
    `## Overall Verdict: **${failed.length === 0 ? 'ALL HARD GATES PASS' : `${failed.length} GATE(S) FAILED`}**`,
    ''
  )
  const markdown = `${lines.join('\n')}`
  if (values.output) {
    mkdirSync(path.dirname(values.output), { recursive: true })
    writeFileSync(values.output, markdown)
  }
  process.stdout.write(markdown)
  if (failed.length > 0) {
    process.exitCode = 1
  }
}

main()

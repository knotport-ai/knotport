// Run with node --experimental-strip-types config/scripts/performance/worker-governor.mjs
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import {
  ConcurrencyGovernor,
  governorTiming
} from '../../../src/main/runtime/orchestration/scheduler/concurrency-governor.ts'

const modes = ['static', 'adaptive']
const timing = Object.fromEntries(
  Object.entries(governorTiming).map(([key, value]) => [key, value / 10])
)
const duration = 3600
const frame = 1000 / 60
let seed = 417
// Balance which policy runs first across six randomized paired blocks.
const combinations = Array.from({ length: 6 }, (_, index) =>
  index % 2 ? modes.toReversed() : modes
)
for (let i = combinations.length - 1; i > 0; i--) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  const j = seed % (i + 1)
  const saved = combinations[i]
  combinations[i] = combinations[j]
  combinations[j] = saved
}

const worker = `
const {createHash} = require('node:crypto')
const data = Buffer.alloc(256*1024, 17)
process.on('disconnect', () => process.exit(0))
setTimeout(() => process.exit(2), 15000)
process.on('message', () => {
  const work = createHash('sha256')
  for (let i = 0; i < 64; i++) work.update(data)
  process.send(work.digest()[0])
})
process.send('ready')
`
const live = new Set()
function stopAll() {
  for (const child of live) {
    child.kill('SIGKILL')
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopAll()
    process.exitCode = 1
  })
}

async function trial(mode) {
  const adaptive = mode === 'adaptive'
  const gov = new ConcurrencyGovernor({ adaptive, minSlots: 2, maxSlots: 4 }, timing)
  const decisions = []
  const workers = []
  const busy = new Set()
  const lateness = []
  let missed = 0,
    completed = 0,
    steps = 0,
    reversals = 0,
    stalls = 0,
    worstControl = 0
  let lastLimit = gov.state.effectiveLimit,
    direction = 0
  let area = 0,
    lastChange,
    start,
    lastTick,
    deadline,
    stopped = false
  let timer, pulse
  function account(now) {
    now = Math.min(now, start + duration)
    area += (now - lastChange) * busy.size
    lastChange = now
  }
  function dispatch() {
    if (stopped || performance.now() >= start + duration) {
      return
    }
    for (const child of workers) {
      if (busy.size >= gov.state.effectiveLimit) {
        break
      }
      if (!busy.has(child)) {
        account(performance.now())
        busy.add(child)
        child.send('work')
      }
    }
  }
  function wake() {
    if (deadline > start + duration) {
      return
    }
    const now = Math.min(performance.now(), start + duration)
    const late = Math.max(0, now - deadline)
    lateness.push(late)
    const skipped = Math.floor(late / frame)
    missed += skipped
    deadline += frame * (1 + skipped)
    timer = setTimeout(wake, Math.max(1, Math.ceil(deadline - performance.now())))
  }
  // Replay identical synthetic headroom, pressure and recovery intervals. No user profile or daemon.
  function tick(now) {
    now = Math.min(now, start + duration)
    const gap = now - lastTick
    lastTick = now
    worstControl = Math.max(worstControl, gap)
    if (gap > timing.cadence * 2) {
      stalls++
    }
    const elapsed = now - start
    gov.observe({
      sampledAtMs: now,
      stale: false,
      host: {
        cpuBusyPct: elapsed >= 1600 && elapsed < 2500 ? 94 : 45,
        ramTotalMiB: 16384,
        ramUsedMiB: 8192,
        memoryPressure: 'normal',
        swapUsedMiB: 0
      },
      power: { source: 'ac', thermal: 'nominal', lowPowerMode: false }
    })
    return 1
  }
  try {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        const child = spawn(process.execPath, ['--max-old-space-size=32', '-e', worker], {
          stdio: ['ignore', 'ignore', 'inherit', 'ipc']
        })
        workers.push(child)
        live.add(child)
        child.once('exit', () => live.delete(child))
        await Promise.race([
          once(child, 'message'),
          once(child, 'exit').then(() => {
            throw new Error('Worker exited before warmup')
          })
        ])
        child.on('message', () => {
          if (stopped) {
            return
          }
          const now = performance.now()
          account(now)
          busy.delete(child)
          if (now < start + duration) {
            completed++
          }
          dispatch()
        })
      })
    )
    start = lastChange = lastTick = performance.now()
    deadline = start + frame
    timer = setTimeout(wake, Math.ceil(frame))
    if (!adaptive) {
      pulse = setInterval(() => tick(performance.now()), timing.cadence)
    }
    gov.start(
      tick,
      () => {
        const next = gov.state.effectiveLimit
        decisions.push(next)
        const delta = next - lastLimit
        if (direction && delta !== direction) {
          reversals++
        }
        direction = delta
        steps++
        lastLimit = next
        dispatch()
      },
      () => performance.now()
    )
    dispatch()
    while (performance.now() < start + duration) {
      await delay(Math.ceil(start + duration - performance.now()))
    }
    stopped = true
    const end = start + duration
    const overrun = performance.now() - end
    if (adaptive && decisions.join(',') !== '4,3') {
      throw new Error(`Unexpected adaptive trace ${decisions.join(',')}`)
    }
    account(end)
    if (live.size !== 4 || process.exitCode) {
      throw new Error('Interrupted run')
    }
    if (end >= deadline) {
      clearTimeout(timer)
      wake()
    }
    worstControl = Math.max(worstControl, end - lastTick)
    if (end - lastTick > timing.cadence * 2) {
      stalls++
    }
    return {
      mode,
      lateness,
      missed,
      rate: (completed * 1000) / (end - start),
      slots: area / (end - start),
      steps,
      reversals,
      stalls,
      worstControl,
      overrun
    }
  } finally {
    stopped = true
    gov.stop()
    clearTimeout(timer)
    clearInterval(pulse)
    const exits = workers.filter((child) => live.has(child)).map((child) => once(child, 'close'))
    stopAll()
    await Promise.all(exits)
  }
}

const rows = []
const stat = (values, lower = false) => {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const median = (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2
  return [
    median,
    sorted[Math.ceil(n * 0.95) - 1],
    sorted[Math.ceil(n * 0.99) - 1],
    sorted[lower ? 0 : n - 1]
  ]
    .map((x) => x.toFixed(2))
    .join(' / ')
}
console.log(
  '|Block|Mode|Wake ms med / p95 / p99 / max|Missed|Units/s|Mean slots|Steps|Reversals|Stalls|Max tick gap ms|Overrun ms|'
)
console.log('|---|---|---|---|---|---|---|---|---|---|---|')
for (const [index, order] of combinations.entries()) {
  for (const mode of order) {
    const pressure =
      process.platform === 'darwin'
        ? Number(
            execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], {
              encoding: 'utf8'
            })
          )
        : 0
    if (pressure >= 4 || process.exitCode) {
      throw new Error('Stopping at memory pressure or interruption')
    }
    const r = await trial(mode)
    rows.push(r)
    console.log(
      [
        '',
        index + 1,
        mode,
        stat(r.lateness),
        r.missed,
        r.rate.toFixed(2),
        r.slots.toFixed(2),
        r.steps,
        r.reversals,
        r.stalls,
        r.worstControl.toFixed(2),
        r.overrun.toFixed(2),
        ''
      ].join('|')
    )
    await delay(250)
  }
}
console.log('\n|Metric, median / p95 / p99 / worst|static|adaptive|\n|---|---|---|')
for (const metric of [
  'lateness',
  'missed',
  'rate',
  'slots',
  'steps',
  'reversals',
  'stalls',
  'worstControl',
  'overrun'
]) {
  console.log(
    [
      '',
      metric,
      ...modes.map((mode) =>
        stat(
          rows.filter((r) => r.mode === mode).flatMap((r) => r[metric]),
          metric === 'rate' || metric === 'slots'
        )
      ),
      ''
    ].join('|')
  )
}
if (live.size) {
  throw new Error('Workers remain')
}

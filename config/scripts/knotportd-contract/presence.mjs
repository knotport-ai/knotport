import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: { binary: { type: 'string' }, load: { type: 'boolean' } }
})
const binary = resolve(
  values.binary ??
    join(
      process.env.CARGO_TARGET_DIR ?? 'native/target',
      'release',
      process.platform === 'win32' ? 'knotportd-rs.exe' : 'knotportd-rs'
    )
)

async function withSidecar(run) {
  const child = spawn(binary, ['serve'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
  await once(child, 'spawn')
  const stopped = once(child, 'close')
  const pending = new Map()
  const subscribers = new Map()
  let id = 0
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    const frame = JSON.parse(line)
    if (frame.event === 'presence.update') {
      subscribers.get(frame.subscriptionId)?.(frame.frame)
    } else {
      pending.get(frame.id)?.(frame)
    }
  })
  function request(op, fields = {}) {
    const requestId = ++id
    return new Promise((accept, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId)
        reject(new Error(`No reply from ${op}`))
      }, 3000)
      pending.set(requestId, (frame) => {
        clearTimeout(timer)
        pending.delete(requestId)
        accept(frame)
      })
      child.stdin.write(`${JSON.stringify({ op, id: requestId, ...fields })}\n`)
    })
  }
  const call = async (op, fields) => {
    const frame = await request(op, fields)
    assert.equal(frame.ok, true, `${op}: ${frame.error ?? ''}`)
    return frame.result
  }
  try {
    await run({ call, request, subscribers, pid: child.pid })
  } finally {
    child.stdin.end()
    const kill = setTimeout(() => child.kill(), 3000)
    await stopped
    clearTimeout(kill)
    lines.close()
  }
}

function activity(id, kind, startedAtMs = Date.now()) {
  return { id, kind, startedAtMs, source: 'provider' }
}

function ingest(call, subject, first, payloads, generation = 1) {
  return call('presence-ingest', {
    subject,
    generation,
    events: payloads.map((payload, i) => ({ sequence: first + i, payload }))
  })
}

function ack(call, subscriptionId, frame) {
  return call('presence-ack', { subscriptionId, epoch: frame.epoch, revision: frame.revision })
}

async function contract({ call, request, subscribers }) {
  assert.deepEqual((await call('health')).presence, { version: 1, observe: true, wake: false })
  const subject = 'synthetic-presence'
  const subjects = [subject]
  const { subscriptionId, frame } = await call('presence-subscribe', { subjects })
  assert.equal(frame.kind, 'full')
  assert.deepEqual(frame.subjects, [{ subject, availability: 'live', updatedAtMs: 0, lanes: [] }])
  assert.equal(
    (
      await request('presence-ack', {
        subscriptionId,
        epoch: 'previous-epoch',
        revision: frame.revision
      })
    ).errorCode,
    'stale_revision'
  )
  const received = []
  subscribers.set(subscriptionId, (update) => received.push(update))
  const active = [
    activity('read', 'read'),
    activity('cmd', 'command'),
    activity('approval', 'approval')
  ]
  const reset = [{ kind: 'source_reset', active }]
  assert.deepEqual(await ingest(call, subject, 1, reset), {
    acceptedThrough: 1,
    resyncRequired: false
  })
  assert.deepEqual(await ingest(call, subject, 1, reset), {
    acceptedThrough: 1,
    resyncRequired: false
  })
  await delay(230)
  assert.equal(received.length, 0)
  await ack(call, subscriptionId, frame)
  for (let i = 0; i < 30 && received.length === 0; i++) {
    await delay(10)
  }
  assert.equal(received.length, 1)
  const [delta] = received
  assert.equal(delta.baseRevision, frame.revision)
  assert.equal(delta.kind, 'delta')
  assert.deepEqual(
    delta.upsert[0].lanes.map((lane) => lane.kind),
    ['research', 'do', 'wait_for_you']
  )
  assert.deepEqual(await ingest(call, subject, 3, [{ kind: 'settled', id: 'read' }]), {
    acceptedThrough: 1,
    resyncRequired: true
  })
  assert.equal((await call('presence-snapshot', { subjects })).subjects[0].availability, 'stale')
  assert.deepEqual(await ingest(call, subject, 4, [{ kind: 'source_reset', active: [] }]), {
    acceptedThrough: 4,
    resyncRequired: false
  })
  assert.deepEqual((await call('presence-snapshot', { subjects })).subjects[0].lanes, [])
  assert.equal(
    (
      await request('presence-ingest', {
        subject,
        generation: 1,
        events: [
          {
            sequence: 5,
            payload: {
              kind: 'activity',
              activity: { ...activity('blocked', 'read'), text: 'synthetic content' }
            }
          }
        ]
      })
    ).errorCode,
    'invalid_input'
  )
  assert.equal(
    (
      await request('presence-ingest', {
        subject,
        generation: 1,
        events: Array.from({ length: 65 }, (_, i) => ({
          sequence: 5 + i,
          payload: { kind: 'settled', id: 'read' }
        }))
      })
    ).errorCode,
    'invalid_input'
  )
  assert.equal(
    (await request('presence-snapshot', { subjects: ['x'.repeat(66_000)] })).errorCode,
    'invalid_input'
  )
  assert.deepEqual(await call('presence-unsubscribe', { subscriptionId }), { closed: true })
  assert.deepEqual(await call('presence-unsubscribe', { subscriptionId }), { closed: true })
  await delay(220)
  assert.equal(received.length, 1)
  assert.equal(
    (
      await request('presence-ack', {
        subscriptionId,
        epoch: frame.epoch,
        revision: delta.revision
      })
    ).errorCode,
    'unknown_subscription'
  )
  console.log('6 presence stdio methods passed')
  return frame.epoch
}

function readResources(pid) {
  const result = execFileSync('ps', ['-p', String(pid), '-o', 'time=', '-o', 'rss='], {
    encoding: 'utf8'
  }).trim()
  const [cpu, rss] = result.split(/\s+/)
  const cpuSeconds = cpu
    .split(/[:-]/)
    .map(Number)
    .reduce((total, unit) => total * 60 + unit, 0)
  return { cpuSeconds, rssKiB: Number(rss) }
}

async function load({ call, subscribers, pid }) {
  const subjects = Array.from({ length: 50 }, (_, index) => `synthetic-${index}`)
  const pending = new Map()
  const sequences = new Map(subjects.map((subject) => [subject, 2]))
  const latencies = []
  const frames = []
  await call('health')
  const start = readResources(pid)
  for (const selection of [subjects.slice(0, 25), subjects.slice(25)]) {
    const { subscriptionId, frame } = await call('presence-subscribe', { subjects: selection })
    subscribers.set(subscriptionId, (update) => {
      frames.push(performance.now())
      for (const snapshot of update.upsert) {
        const expected = pending.get(snapshot.subject)
        if (
          expected &&
          snapshot.lanes.some((lane) => lane.activities.some((tool) => tool.id === expected.marker))
        ) {
          latencies.push(performance.now() - expected.start)
          pending.delete(snapshot.subject)
        }
      }
      void ack(call, subscriptionId, update)
    })
    await ack(call, subscriptionId, frame)
  }
  await Promise.all(
    subjects.map((subject) => ingest(call, subject, 1, [{ kind: 'source_reset', active: [] }]))
  )
  const wall = performance.now()
  let peak = start.rssKiB
  const sample = setInterval(() => {
    peak = Math.max(peak, readResources(pid).rssKiB)
  }, 100)
  const bursts = 30
  const toolCalls = 10
  try {
    for (let burst = 0; burst < bursts; burst++) {
      await Promise.all(
        subjects.map((subject) => {
          const marker = `burst-${burst}-marker`
          const first = sequences.get(subject)
          const payloads = []
          if (burst > 0) {
            payloads.push({ kind: 'settled', id: `burst-${burst - 1}-marker` })
          }
          for (let tool = 0; tool < toolCalls; tool++) {
            const id = `burst-${burst}-tool-${tool}`
            payloads.push(
              { kind: 'activity', activity: activity(id, tool % 2 ? 'read' : 'command') },
              { kind: 'settled', id }
            )
          }
          payloads.push({ kind: 'activity', activity: activity(marker, 'command') })
          sequences.set(subject, first + payloads.length)
          pending.set(subject, { marker, start: performance.now() })
          return ingest(call, subject, first, payloads)
        })
      )
      for (let i = 0; i < 100 && pending.size > 0; i++) {
        await delay(10)
      }
      assert.equal(pending.size, 0, `Snapshot deadline missed on burst ${burst}`)
    }
  } finally {
    clearInterval(sample)
  }
  const seconds = (performance.now() - wall) / 1000
  const finish = readResources(pid)
  latencies.sort((a, b) => a - b)
  const percentile = (p) => Number(latencies[Math.ceil(latencies.length * p) - 1].toFixed(1))
  const cpuSeconds = Number((finish.cpuSeconds - start.cpuSeconds).toFixed(3))
  console.log(
    JSON.stringify({
      sessions: subjects.length,
      bursts,
      toolCalls: toolCalls * bursts * subjects.length,
      events: subjects.length * (2 + bursts * (toolCalls * 2 + 2) - 2),
      samples: latencies.length,
      frames: frames.length,
      wallSeconds: Number(seconds.toFixed(3)),
      cpuSeconds,
      oneCorePercent: Number(((100 * cpuSeconds) / seconds).toFixed(2)),
      idleRssKiB: start.rssKiB,
      peakRssKiB: Math.max(peak, finish.rssKiB),
      finalRssKiB: finish.rssKiB,
      snapshotP50Ms: percentile(0.5),
      snapshotP95Ms: percentile(0.95),
      snapshotMaxMs: percentile(1)
    })
  )
}

if (values.load) {
  await withSidecar(load)
} else {
  let firstEpoch
  await withSidecar(async (transport) => {
    firstEpoch = await contract(transport)
  })
  await withSidecar(async ({ call }) => {
    const recovered = await call('presence-snapshot', { subjects: ['synthetic-presence'] })
    assert.notEqual(recovered.epoch, firstEpoch)
    assert.deepEqual(recovered.subjects[0].lanes, [])
  })
}

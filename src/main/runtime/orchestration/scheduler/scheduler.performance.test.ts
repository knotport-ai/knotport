import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { expect, it } from 'vitest'
import { SchedulerClient } from './client'
import { pool, task } from './scheduler-test-fixture'
it('reschedules 500 warm tasks at p95 < 3ms including worker transit and rejects every stale revision', async () => {
  const code = buildSync({
    entryPoints: [join(__dirname, 'scheduler-entry.ts')],
    platform: 'node',
    bundle: true,
    write: false
  }).outputFiles[0].text
  const client = new SchedulerClient(() => new Worker(code, { eval: true }))
  try {
    const tasks = Array.from({ length: 500 }, (_, i) => ({
      ...task(String(i), i >= 50 ? [String(i - 50)] : []),
      touches: [{ root: 'shared', kind: 'file' as const, path: `src/${i % 181}` }]
    }))
    const initial = await client.send({ verb: 'load', tasks, pool }, 0)
    expect(initial).toMatchObject({ ok: true, revision: 0 })
    const times: number[] = []
    let staleAccepted = 0
    for (let revision = 0; revision < 350; revision++) {
      const priority = revision % 101
      const proposal = {
        verb: 'propose' as const,
        key: String(revision % 500),
        revision,
        preference: { priority, preferredLane: 1 as const, pin: { x: 0.75, y: priority / 100 } }
      }
      const start = performance.now()
      const result = await client.send(proposal, 0)
      if (revision >= 50) {
        times.push(performance.now() - start)
      }
      if (
        !result.ok ||
        result.rejected ||
        result.revision !== revision + 1 ||
        result.rows.length !== 500
      ) {
        throw new Error('Invalid reschedule')
      }
      const stale = await client.send(proposal, 0)
      if (!stale.ok || stale.rejected !== 'stale' || stale.revision !== revision + 1) {
        staleAccepted++
      }
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(times.length * 0.95) - 1]
    console.info({ tasks: 500, samples: times.length, p50: times[149], p95, staleAccepted })
    expect(staleAccepted).toBe(0)
    expect(p95).toBeLessThan(3)
  } finally {
    client.dispose()
  }
}, 20000)

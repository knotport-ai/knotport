// @knotport-isolated-worker -- This suite owns a temporary worker bundle and real worker threads.
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { GatewayShadowWorkerClient } from './gateway-shadow-worker-client'
import { GATEWAY_SHADOW_WORKER_MODE } from './gateway-shadow-worker-protocol'

it('uses the reader entry in a separate shadow worker and resumes its ledger after the worker restarts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knotport-gateway-worker-'))
  const entry = join(root, 'orchestration-reader-entry.cjs')
  const path = join(root, 'projection.sqlite')
  const workers: Worker[] = []
  function open() {
    return new GatewayShadowWorkerClient(path, () => {
      const worker = new Worker(entry, {
        workerData: { mode: GATEWAY_SHADOW_WORKER_MODE, path }
      })
      workers.push(worker)
      return worker
    })
  }
  let client: GatewayShadowWorkerClient | undefined
  try {
    await build({
      entryPoints: [
        resolve('src/main/runtime/orchestration/db/reader-worker/orchestration-reader-entry.ts')
      ],
      outfile: entry,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      logLevel: 'silent'
    })
    client = open()
    const initial = await client.call('snapshot')
    expect(
      await client.call('orchestration', join(root, 'absent.db'), join(root, 'absent-work.db'))
    ).toEqual([])
    await client.call('reconcile', 'orchestration', [
      {
        kind: 'task',
        task: { id: 'task', title: 'A task', createdAt: 1, status: 'ready' }
      }
    ])
    const committed = await client.call('snapshot')
    expect(committed.cursor.sequence).toBe(1)
    client.close()
    await workers[0]?.terminate()
    client = open()
    expect(await client.call('snapshot')).toEqual(committed)
    expect(await client.call('eventsAfter', initial.cursor)).toMatchObject([
      { type: 'event', event: { sequence: 1, sourceGatewayId: initial.cursor.sourceGatewayId } }
    ])
  } finally {
    client?.close()
    await Promise.all(workers.map((worker) => worker.terminate()))
    await rm(root, { recursive: true, force: true })
  }
})

// @knotport-isolated-worker -- This suite owns a temporary worker bundle and real worker threads.
import { build } from 'esbuild'
import { randomUUID } from 'node:crypto'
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
    await client.call(
      'reconcile',
      'orchestration',
      [
        {
          kind: 'task',
          task: { id: 'task', title: 'A task', createdAt: 1, status: 'ready' }
        }
      ],
      'owner'
    )
    const committed = await client.call('snapshot')
    expect(committed.cursor.sequence).toBe(1)
    const actor = { accountId: 'owner', deviceId: 'test-device' }
    const clientOperationKey = randomUUID()
    const identity = { principalId: 'owner', clientOperationKey, authorityInstance: randomUUID() }
    const starting = {
      schemaVersion: 1 as const,
      targetGatewayId: initial.cursor.sourceGatewayId,
      authorityEpoch: 1,
      expiresAt: 1000,
      clientOperationKey,
      actor,
      status: 'accepted' as const
    }
    const claim = { ...identity, fingerprint: 'test-fingerprint', receipt: starting }
    expect(await client.call('claimCommand', claim)).toEqual({ receipt: starting, acquired: true })
    const receipt = await client.call('finishCommand', {
      ...identity,
      type: 'messageBot',
      settledAt: 500,
      receipt: { ...starting, status: 'applied', resourceId: 'chat' }
    })
    client.close()
    await workers[0]?.terminate()
    client = open()
    expect(await client.call('snapshot')).toEqual({
      ...committed,
      cursor: { ...committed.cursor, sequence: 2 }
    })
    expect(
      await client.call('claimCommand', { ...claim, authorityInstance: randomUUID() })
    ).toEqual({ receipt, acquired: false })
    expect(await client.call('eventsAfter', initial.cursor)).toMatchObject([
      { type: 'event', event: { sequence: 1, sourceGatewayId: initial.cursor.sourceGatewayId } },
      {
        type: 'event',
        event: { sequence: 2, eventId: receipt.eventId, change: { type: 'commandApplied', actor } }
      }
    ])
  } finally {
    client?.close()
    await Promise.all(workers.map((worker) => worker.terminate()))
    await rm(root, { recursive: true, force: true })
  }
})

import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { buildSync } from 'esbuild'
import { expect, it } from 'vitest'
import { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import { readScheduleSource, saveProposal } from '../../../orchestration/db/schedule-source'
import { readScanBatch, saveScan } from '../../../orchestration/db/schedule-scans'
import { ScheduleSession } from '../../../orchestration/scheduler/session'
import { SchedulerClient } from '../../../orchestration/scheduler/client'
import { ScheduleEvent, replay, type Propose } from '../../../../../shared/orchestration/scheduler'
import { SCHEDULE_METHODS } from './schedule-methods'
import type { RpcContext } from '../../core'

const proposal = {
  verb: 'propose',
  key: 'bot',
  revision: 0,
  preference: { priority: 95, preferredLane: 1, pin: { x: 0.75, y: 0.95 } }
} satisfies Propose

it('projects the real Run, dependency and linked Dispatch once alongside board cards, then reschedules with replay and a single writer', async () => {
  const db = new OrchestrationDb(':memory:')
  const run = db.createRun({
    objective: 'Ship reports',
    coordinatorHandle: 'term_owner',
    coordinatorPaneKey: null
  })
  const first = db.createTask({ runId: run.id, spec: 'Build' })
  const second = db.createTask({ runId: run.id, spec: 'Verify', deps: [first.id] })
  const dispatch = db.createDispatchContext({
    taskId: first.id,
    assigneeHandle: 'term_worker',
    creator: { kind: 'system' },
    maxDepth: 5
  })
  const { batch } = readScanBatch(db, 0)
  for (const input of batch) {
    saveScan(db, input, 'codex/test', {
      minutes: 17,
      tier: 'L2',
      after: input.key === `task:${first.id}` ? [`task:${second.id}`] : [],
      modules: ['src/shared'],
      rationale: 'Shared module',
      preference: { preferredLane: 2, priority: 87, pin: { x: 0.1, y: 0.87 } }
    })
  }
  const code = buildSync({
    entryPoints: [join(__dirname, '../../../orchestration/scheduler/scheduler-entry.ts')],
    platform: 'node',
    bundle: true,
    write: false
  }).outputFiles[0].text
  const events: ScheduleEvent[] = []
  const session = new ScheduleSession(
    db,
    [
      { key: 'bot', dispatchIds: [dispatch.id], updatedAt: 100, status: 'running' },
      { key: 'github', dispatchIds: [], updatedAt: 100, status: 'queued', workspace: 'shared' },
      { key: 'linear', dispatchIds: [], updatedAt: 100, status: 'queued', workspace: 'shared' }
    ],
    7,
    async () => ({
      id: 'pool',
      host: 'local',
      capacity: 6,
      governor: {
        effectiveLimit: 6,
        configuredMax: 8,
        policyMode: 'adaptive',
        pressureState: 'headroom',
        holdRemainingMs: 5000,
        lastDecisionReason: 'headroom',
        queueDepth: 2
      },
      memoryMiB: 8192,
      scratchMiB: 4096,
      accountCap: 3,
      slots: [{ name: 'agent', running: 1 }],
      quotas: [{ name: 'agent', usedPercent: 40 }]
    }),
    (frame) => events.push(ScheduleEvent.parse(frame)),
    new SchedulerClient(() => new Worker(code, { eval: true }))
  )
  try {
    await session.refresh()
    const frame = replay(undefined, events[0])!
    expect(frame.seq).toBe(8)
    expect(frame.pool.governor).toMatchObject({
      effectiveLimit: 6,
      configuredMax: 8,
      policyMode: 'adaptive',
      queueDepth: 2
    })
    expect(frame.rows).toHaveLength(4)
    expect(frame.rows.find((r) => r.key === 'bot')?.work).toMatchObject({
      runId: run.id,
      taskId: first.id,
      dispatchId: dispatch.id
    })
    expect(frame.rows.find((r) => r.work?.taskId === second.id)?.after).toEqual(['bot'])
    const scanned = frame.rows.find((r) => r.key === 'bot')!
    expect(scanned.scan?.preference.pin).toEqual({ x: 0.1, y: 0.87 })
    expect(scanned.after).toEqual([])
    expect(scanned.conflicts).toContain(`task:${second.id}`)
    const queued = frame.rows.find((r) => r.work?.taskId === second.id)!
    expect(queued.finishMs! - queued.startMs!).toBe(17 * 60000)
    expect(scanned.effectivePriority).toBeGreaterThanOrEqual(87)
    expect(frame.rows.find((r) => r.key === 'github')?.conflicts).toEqual(['linear'])
    const results = await Promise.all([
      session.propose({ ...proposal, preference: { ...proposal.preference, priority: 10 } }),
      session.propose(proposal)
    ])
    expect(results).toEqual([{ revision: 0, rejected: 'superseded' }, { revision: 1 }])
    expect(events[1].type).toBe('delta')
    const next = replay(frame, events[1])!
    expect(next.pool.governor).toEqual(frame.pool.governor)
    expect(next.rows.find((r) => r.key === 'bot')?.preference).toEqual(proposal.preference)
    expect(replay(next, events[0])).toBe(next)
    expect(replay(undefined, events[1])).toBeUndefined()
    expect(readScheduleSource(db).preferences.get('bot')).toEqual(proposal.preference)
    expect(await session.propose(proposal)).toEqual({ revision: 1, rejected: 'stale' })
    expect(saveProposal(db, { ...proposal, key: 'linear', revision: 1 })).toEqual({ revision: 2 })
    expect(await session.propose({ ...proposal, revision: 1 })).toEqual({
      revision: 2,
      rejected: 'stale'
    })
    expect(replay(next, events[2])?.revision).toBe(2)
    expect(db.getTask(second.id)?.status).toBe('pending')
    expect(await session.propose({ ...proposal, revision: 2, preference: null })).toEqual({
      revision: 3
    })
    const reset = events.at(-1)!.rows.find((row) => row.key === 'bot')!
    expect(reset.preference).toBeUndefined()
    expect(reset.scan?.preference.preferredLane).toBe(2)
  } finally {
    session.close()
    db.close()
  }
})

it('refuses scheduling calls outside a person window', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Rejection happens before runtime access.
  const ctx = { caller: { kind: 'local-cli' } } as RpcContext
  for (const method of SCHEDULE_METHODS) {
    if (method.name === 'orchestration.schedulePropose') {
      await expect(async () =>
        method.handler({ ...proposal, stream: 'unknown' }, ctx)
      ).rejects.toMatchObject({ code: 'owner_required' })
    }
  }
})

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  GatewayCommandReceiptSchema,
  GatewayCommandSchema,
  GatewaySnapshotSchema,
  type GatewayEvent
} from '../../../shared/gateway/gateway-v1'
import { BotItemsStore } from '../../bots/bot-items-store'
import { BotWorkStore } from '../../bots/bot-work-store'
import Database from '../../sqlite/sync-database'
import { OrchestrationDb } from '../orchestration/db/orchestration-db'
import { approvalReportId } from '../orchestration/workers/approvals/worker-approval-report'
import { GatewayShadow, type GatewayInformation } from './gateway-shadow'
import { readGatewayOrchestration } from './gateway-shadow-sources'
import { readGatewayBotItems } from './gateway-bot-item-source'
import type { GatewayFact } from './gateway-shadow-facts'
import { GatewayShadowStore } from './gateway-shadow-store'

const work = (id: string, status: 'ready' | 'running'): GatewayFact => ({
  kind: 'task',
  task: { id, status, title: 'Test task', createdAt: 1 }
})

it('rebuilds from canonical items, work links, tasks and gates after a restart and a missed wake', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knotport-gateway-shadow-'))
  const taskPath = join(root, 'orchestration.db')
  const itemPath = join(root, 'bot-items.sqlite')
  const workPath = join(root, 'bot-work.sqlite')
  const projectionPath = join(root, 'projection.sqlite')
  const tasks = new OrchestrationDb(taskPath)
  const items = BotItemsStore.open(itemPath)
  const botWork = BotWorkStore.open(workPath)
  const run = tasks.createRun({
    objective: 'Example',
    coordinatorHandle: 'coord',
    coordinatorPaneKey: null
  })
  const task = tasks.createTask({
    runId: run.id,
    taskTitle: 'Publish release',
    spec: 'Private specification'
  })
  const gate = tasks.createGate({ taskId: task.id, question: 'Choose a release' })
  const workerTask = tasks.createTask({ runId: run.id, spec: 'A worker needs permission' })
  const dispatch = tasks.createDispatchContext({
    taskId: workerTask.id,
    assigneeHandle: 'worker',
    creator: { kind: 'system' },
    maxDepth: Number.MAX_SAFE_INTEGER
  })
  tasks.insertMessage({
    id: approvalReportId(dispatch.id, 'approval-1', 'open'),
    runId: run.id,
    from: 'worker',
    to: 'coord',
    subject: 'Needs approval',
    type: 'escalation',
    payload: JSON.stringify({
      approval: {
        v: 1,
        approvalId: 'approval-1',
        state: 'open',
        worker: { handle: 'worker', dispatchId: dispatch.id, taskId: workerTask.id },
        summary: { title: 'Approve action', detail: null, reason: null },
        allowedActions: ['allow', 'deny']
      }
    })
  })
  const actor = { kind: 'bot', botId: 'owner-bot', chatId: 'home' } as const
  const item = items.add(
    {
      ownerBotId: actor.botId,
      chatId: actor.chatId,
      source: { kind: 'home', title: null },
      title: 'Review release',
      status: 'working',
      links: []
    },
    actor,
    10
  )
  items.set(
    item.uid,
    {
      status: 'needs_you',
      ask: { questions: [{ prompt: 'Which release?', options: [] }] }
    },
    actor,
    11
  )
  botWork.bind({
    botId: actor.botId,
    taskId: task.id,
    dispatchId: 'example-dispatch',
    address: { source: 'chat', externalId: actor.chatId },
    host: 'local'
  })

  const errors = vi.fn()
  const openShadow = () =>
    new GatewayShadow(
      new GatewayShadowStore(projectionPath),
      {
        orchestration: () => readGatewayOrchestration(taskPath, workPath),
        botItems: () => readGatewayBotItems(itemPath, 20, `${itemPath}-goals`),
        structuredPrompts: () => [],
        sharedBotApprovals: () => [],
        botChats: () => []
      },
      errors
    )
  let shadow = openShadow()
  try {
    await shadow.refresh()
    const initial = GatewaySnapshotSchema.parse(await shadow.snapshot())
    expect(initial.records).toHaveLength(6)
    expect(initial.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          task: expect.objectContaining({
            id: `task:${task.id}`,
            status: tasks.getTask(task.id)?.status,
            botId: actor.botId
          })
        }),
        expect.objectContaining({
          attention: expect.objectContaining({ decisionType: 'question', status: 'open' })
        }),
        expect.objectContaining({
          attention: expect.objectContaining({
            decisionType: 'approval',
            status: 'open',
            taskId: `task:${workerTask.id}`
          })
        }),
        expect.objectContaining({
          attention: expect.objectContaining({ decisionType: 'needsYou', status: 'open' })
        })
      ])
    )
    expect(JSON.stringify(initial)).not.toContain('Private specification')

    // This update has no subscription in the test, so the repair read must discover it.
    tasks.resolveGate(gate.id, 'Release selected')
    await shadow.refresh()
    expect((await shadow.snapshot()).records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          attention: expect.objectContaining({
            id: `decision-gate:${gate.id}`,
            status: tasks.getGate(gate.id)?.status
          })
        })
      ])
    )

    shadow.stop()
    tasks.updateTaskStatus(task.id, 'completed')
    items.ownerStatus({ uids: [item.uid], to: 'done' }, { kind: 'owner' }, 30)

    shadow = openShadow()
    await shadow.refresh()
    const caughtUp = await shadow.snapshot()
    expect(caughtUp.cursor.sourceGatewayId).toBe(initial.cursor.sourceGatewayId)
    expect(caughtUp.records).toHaveLength(6)
    expect(caughtUp.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          task: expect.objectContaining({
            id: `task:${task.id}`,
            status: tasks.getTask(task.id)?.status
          })
        }),
        expect.objectContaining({
          task: expect.objectContaining({ id: `bot-item:${item.uid}`, status: 'completed' })
        }),
        expect.objectContaining({
          attention: expect.objectContaining({ decisionType: 'question', status: 'resolved' })
        }),
        expect.objectContaining({ attention: expect.objectContaining({ outcome: 'completed' }) })
      ])
    )

    const received: GatewayEvent[] = []
    for await (const frame of shadow.events(initial.cursor)) {
      expect(frame.type).toBe('event')
      if (frame.type === 'event') {
        received.push(frame.event)
        if (frame.event.sequence === caughtUp.cursor.sequence) {
          break
        }
      }
    }
    expect(received.map((event) => event.sequence)).toEqual(
      Array.from({ length: received.length }, (_, i) => initial.cursor.sequence + i + 1)
    )
    expect(received.length).toBe(caughtUp.cursor.sequence - initial.cursor.sequence)
    expect(new Set(received.map((event) => event.eventId)).size).toBe(received.length)
    await shadow.refresh()
    expect(await shadow.snapshot()).toEqual(caughtUp)
    expect(errors).not.toHaveBeenCalled()
  } finally {
    shadow.stop()
    botWork.dispose()
    items.dispose()
    tasks.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('retains news identity and monotonic order across restart, duplicate hooks and cursor expiry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knotport-gateway-cursors-'))
  const path = join(root, 'projection.sqlite')
  let journal = new GatewayShadowStore(path, 2)
  const news: GatewayInformation = {
    kind: 'information',
    id: 'test-completion',
    summary: 'Agent turn completed',
    occurredAt: 2,
    outcome: 'completed'
  }
  try {
    const empty = journal.snapshot().cursor
    journal.recordInformation(news)
    const first = journal.eventsAfter(empty)
    expect(first).toHaveLength(1)
    const afterNews = journal.snapshot().cursor
    journal.recordInformation({ ...news, occurredAt: 3 })
    expect(journal.snapshot().cursor).toEqual(afterNews)
    journal.reconcile('orchestration', [work('a', 'ready')])
    journal.reconcile('orchestration', [work('a', 'running')])
    journal.close()

    journal = new GatewayShadowStore(path, 2)
    const afterRestart = journal.snapshot()
    expect(afterRestart.cursor).toEqual({ ...empty, sequence: 3 })
    expect(afterRestart.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ task: expect.objectContaining({ id: 'a', status: 'running' }) }),
        expect.objectContaining({ attention: news })
      ])
    )
    expect(journal.eventsAfter(empty)).toEqual([
      { type: 'reset', reason: 'cursorExpired', cursor: afterRestart.cursor }
    ])
    const replay = journal.eventsAfter(afterNews)
    expect(replay.map((frame) => frame.type === 'event' && frame.event.sequence)).toEqual([2, 3])
    expect(
      new Set([...first, ...replay].map((frame) => frame.type === 'event' && frame.event.eventId))
        .size
    ).toBe(3)
    journal.recordInformation(news)
    expect(journal.snapshot()).toEqual(afterRestart)
    expect(journal.eventsAfter({ ...afterNews, sourceGatewayId: 'another-host' })[0]).toMatchObject(
      {
        type: 'reset',
        reason: 'invalidCursor'
      }
    )
    const corrupt = new Database(path)
    try {
      corrupt.prepare('DELETE FROM gateway_events WHERE sequence = 2').run()
      expect(journal.eventsAfter(afterNews)[0]).toMatchObject({
        type: 'reset',
        reason: 'historyGap'
      })
    } finally {
      corrupt.close()
    }
  } finally {
    journal.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps an attention occurrence stable across projection changes and resets', () => {
  const journal = new GatewayShadowStore(':memory:')
  try {
    const prompt = {
      id: 'prompt',
      kind: 'decision',
      summary: 'Approve?',
      occurredAt: 1,
      decisionType: 'approval',
      status: 'open',
      sourceRevision: '1'
    } as const
    journal.reconcile('structuredPrompts', [{ kind: 'attention', attention: prompt }])
    const first = journal.snapshot().records[0]
    journal.reconcile('structuredPrompts', [])
    journal.reconcile('structuredPrompts', [
      { kind: 'attention', attention: { ...prompt, sourceRevision: '2' } }
    ])
    expect(first?.kind).toBe('attention')
    expect(journal.snapshot().records[0]).toMatchObject({
      revision: 3,
      attentionEventId: first?.kind === 'attention' ? first.attentionEventId : undefined
    })
  } finally {
    journal.close()
  }
})

it('does not clear a source when reading it fails and preserves stream cancellation', async () => {
  let fail = false
  const onError = vi.fn()
  const shadow = new GatewayShadow(
    new GatewayShadowStore(':memory:'),
    {
      orchestration: () => {
        if (fail) {
          throw new Error('unreadable')
        }
        return [work('a', 'ready')]
      },
      botItems: () => [],
      structuredPrompts: () => [],
      sharedBotApprovals: () => [],
      botChats: () => []
    },
    onError
  )
  try {
    await shadow.refresh()
    const start = await shadow.snapshot()
    fail = true
    await shadow.refresh()
    expect(await shadow.snapshot()).toEqual(start)
    expect(onError).toHaveBeenCalledOnce()
    const cancel = new AbortController()
    const stream = shadow.events(start.cursor, cancel.signal)
    const waiting = stream.next()
    cancel.abort()
    expect(await waiting).toMatchObject({ done: true })
  } finally {
    shadow.stop()
  }
})

it('describes pending offline decisions and cancelling submission without allowing task cancellation', () => {
  const envelope = {
    schemaVersion: 1,
    clientOperationKey: 'e701b125-d899-4d29-8720-baf40e82188c',
    targetGatewayId: 'example-host',
    authorityEpoch: 1,
    expiresAt: 1000
  }
  expect(
    GatewayCommandSchema.safeParse({
      ...envelope,
      type: 'answerDecision',
      attentionId: 'decision',
      expectedRevision: 4,
      answer: { kind: 'choice', choiceId: 'allow' }
    }).success
  ).toBe(true)
  expect(
    GatewayCommandSchema.safeParse({
      ...envelope,
      type: 'cancelPendingCommand',
      pendingOperationKey: '1300dd95-25cd-4c0e-b905-476593f83f71'
    }).success
  ).toBe(true)
  expect(GatewayCommandSchema.safeParse({ ...envelope, type: 'cancelTask' }).success).toBe(false)
  for (const status of ['pending', 'cancelled', 'conflict', 'expired']) {
    expect(
      GatewayCommandReceiptSchema.safeParse({
        ...envelope,
        actor: { accountId: 'owner', deviceId: 'paired-phone' },
        status
      }).success
    ).toBe(true)
  }
})

import { afterEach, expect, it, vi } from 'vitest'
import { testKnotportSessionId } from '../../../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import {
  HOST_TEST_LOCATION,
  HOST_TEST_SESSION
} from '../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { makeTestBot } from '../../../../bots/bot.test-fixture'
import { OrchestrationDb } from '../../db/orchestration-db'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { retireCoordinatorChatRuns } from '../../db/runs/retired-coordinator-runs'
import { reconcileLifecycleMessage } from '../lifecycle/lifecycle-reconciliation'
import { redriveRetiredChatWorkerResults } from './retired-chat-worker-result'

const origin = testKnotportSessionId(HOST_TEST_SESSION)
const replacement = testKnotportSessionId('af9bae64-7b60-45bb-81ff-2760ecf2a44a')
let rig: QueuedMessageTestRig | undefined
let db: OrchestrationDb | undefined

afterEach(async () => {
  setStructuredAgentSessionHost(null)
  await rig?.dispose()
  db?.close()
})

async function fixture(owner = true) {
  const current = (rig = await createQueuedMessageTestRig({
    restartable: true,
    location: { ...HOST_TEST_LOCATION, workspaceId: 'folder:fixture-home', workspaceKind: 'folder' }
  }))
  setStructuredAgentSessionHost(current.host)
  const store = (db = new OrchestrationDb(':memory:'))
  const source = current.store.getRecord(origin)!
  const bot = makeTestBot({
    folderWorkspaceId: source.location.workspaceId.replace(/^folder:/, ''),
    hostId: 'local'
  })
  const runtime = { bots: { list: () => [bot] } } as unknown as Pick<KnotportRuntimeService, 'bots'>
  store.recordBotConversationActsFor(origin, { actsFor: [{ kind: owner ? 'owner' : 'unknown' }] })
  const run = store.createRun({
    objective: 'Retired chat completion',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorKnotportSessionId: origin
  })
  const task = store.createTask({ runId: run.id, spec: 'Read the fixture' })
  const dispatch = store.createDispatchContext({
    taskId: task.id,
    assigneeHandle: 'term_fixture_worker',
    maxDepth: 2,
    creator: { kind: 'session', knotportSessionId: origin }
  })
  store.db
    .prepare("UPDATE dispatch_contexts SET starter_person = 'owner' WHERE id = ?")
    .run(dispatch.id)
  retireCoordinatorChatRuns(store, origin)
  const message = store.insertMessage({
    runId: run.id,
    to: `run:${run.id}`,
    from: 'term_fixture_worker',
    type: 'worker_done',
    subject: 'Fixture completed',
    body: 'ARCHIVED_RESULT_3',
    senderDispatchId: dispatch.id,
    payload: JSON.stringify({ outcome: 'succeeded', taskId: task.id, dispatchId: dispatch.id })
  })
  expect(reconcileLifecycleMessage(store, message).action).toBe('completed')
  return { current, store, runtime, message, run, task }
}

it('reopens the former Home and persists a single status without waking either provider or rebinding the Run', async () => {
  const { current, store, runtime, message, run, task } = await fixture()
  expect(store.getMessageById(message.id)).toMatchObject({ read: 0, delivered_at: null })
  await current.host.history({ sessionId: origin, direction: 'tail' })
  await redriveRetiredChatWorkerResults(runtime, store, replacement)
  expect(store.getMessageById(message.id)?.read).toBe(0)
  await redriveRetiredChatWorkerResults(runtime, store, origin)
  await redriveRetiredChatWorkerResults(runtime, store, origin)
  const history = await current.host.history({ sessionId: origin, direction: 'tail' })
  expect(JSON.stringify(history).match(/ARCHIVED_RESULT_3/g)).toHaveLength(1)
  expect(store.getMessageById(message.id)?.read).toBe(1)
  expect(store.getMessageById(message.id)?.delivered_at).toBeTruthy()
  expect(store.getRunRaw(run.id)).toMatchObject({
    consumer_generation: 2,
    coordinator_knotport_session_id: null
  })
  expect(store.getTask(task.id)?.status).toBe('completed')
  expect(current.dispatch).not.toHaveBeenCalled()
})

it('recovers the exact reservation after a journal write failure', async () => {
  const { current, store, runtime, message } = await fixture()
  const { journal } = await current.host.conversation(origin)
  vi.spyOn(journal, 'appendItem').mockRejectedValueOnce(new Error('fixture write interrupted'))
  await expect(redriveRetiredChatWorkerResults(runtime, store, origin)).rejects.toThrow(
    'interrupted'
  )
  expect(store.getMessageById(message.id)).toMatchObject({
    read: 0,
    to_handle: `retired-chat-report:${origin}`
  })
  await redriveRetiredChatWorkerResults(runtime, store, origin)
  expect(store.getMessageById(message.id)?.read).toBe(1)
})

it('does not publish a worker report into an ambiguous conversation', async () => {
  const { current, store, runtime, message } = await fixture(false)
  await redriveRetiredChatWorkerResults(runtime, store, origin)
  expect(store.getMessageById(message.id)?.read).toBe(0)
  expect(current.dispatch).not.toHaveBeenCalled()
})

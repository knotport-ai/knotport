import { afterEach, beforeEach, expect, it } from 'vitest'
import { testKnotportSessionId } from '../../../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import { OrchestrationDb } from '../orchestration-db'

const CHAT = testKnotportSessionId('asking-chat')
const OTHER = testKnotportSessionId('other-chat')
let db: OrchestrationDb

beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

function startWorker(name: string): string {
  const run = db.createRun({ objective: 'o', coordinatorHandle: null, coordinatorPaneKey: null })
  const task = db.createTask({ runId: run.id, spec: name })
  return db.createDispatchContext({
    taskId: task.id,
    assigneeHandle: name,
    creator: { kind: 'terminal', handle: 'coord', knotportSessionId: CHAT },
    maxDepth: 4
  }).id
}
const finish = (id: string) =>
  db.db.prepare("UPDATE dispatch_contexts SET status = 'completed' WHERE id = ?").run(id)

it('stays open until the last worker a chat started has finished', () => {
  expect(db.hasOpenDispatchCreatedBySession(CHAT)).toBe(false)
  const first = startWorker('first')
  const second = startWorker('second')
  expect(db.hasOpenDispatchCreatedBySession(CHAT)).toBe(true)
  expect(db.hasOpenDispatchCreatedBySession(OTHER)).toBe(false)
  finish(first)
  expect(db.hasOpenDispatchCreatedBySession(CHAT)).toBe(true)
  finish(second)
  expect(db.hasOpenDispatchCreatedBySession(CHAT)).toBe(false)
})

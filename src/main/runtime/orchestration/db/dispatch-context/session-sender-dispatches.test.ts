import { afterEach, beforeEach, expect, it } from 'vitest'
import { testKnotportSessionId } from '../../../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import { OrchestrationDb } from '../orchestration-db'
import { readSessionDispatchIdsNamed } from './session-sender-dispatches'

const CHAT = testKnotportSessionId('asking-chat')
const OTHER = testKnotportSessionId('other-chat')
const AT = Date.parse('2027-01-15T08:00:00Z')
let db: OrchestrationDb

beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

/** A finished Dispatch of the chat's, started this many minutes after `AT`. */
function dispatched(assignee: string, minutes: number, creator = CHAT): string {
  const run = db.createRun({ objective: 'o', coordinatorHandle: null, coordinatorPaneKey: null })
  const task = db.createTask({ runId: run.id, spec: assignee })
  const { id } = db.createDispatchContext({
    taskId: task.id,
    assigneeHandle: assignee,
    creator: { kind: 'terminal', handle: 'coord', knotportSessionId: creator },
    maxDepth: 4
  })
  const at = new Date(AT + minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')
  db.db
    .prepare("UPDATE dispatch_contexts SET status = 'failed', dispatched_at = ? WHERE id = ?")
    .run(at, id)
  return id
}

const sentBy = (handle: string, minutes: number) => ({
  handles: [handle],
  knotportSessionId: null,
  sentAt: AT + minutes * 60_000
})
const named = (
  dispatchIds: string[],
  ...senders: Parameters<typeof readSessionDispatchIdsNamed>[2]['senders'][number][]
) => readSessionDispatchIdsNamed(db, CHAT, { dispatchIds, senders })

it('finds a Dispatch by its id or its sender, however many the chat started since', () => {
  const old = dispatched('atlas', 0)
  for (let index = 1; index <= 50; index += 1) {
    dispatched(`worker-${index}`, index)
  }
  expect(db.listDispatchIdsCreatedBySession(CHAT, 50)).not.toContain(old)
  expect(named([old])).toEqual([old])
  expect(named([], sentBy('atlas', 60))).toEqual([old])
  expect(named([], sentBy('nobody', 60))).toEqual([])
})

it("takes the one its sender had started by then, and none of another chat's", () => {
  const first = dispatched('atlas', 0)
  const second = dispatched('atlas', 10)
  const theirs = dispatched('birch', 0, OTHER)
  expect(named([], sentBy('atlas', 5))).toEqual([first])
  expect(named([], sentBy('atlas', 10))).toEqual([second])
  expect(named([], sentBy('atlas', -1))).toEqual([])
  expect(named([theirs], sentBy('birch', 60))).toEqual([])
})

it('knows a chat that worked for it by its session', () => {
  const id = dispatched('structured-handle', 0)
  const session = testKnotportSessionId('worker-chat')
  db.db
    .prepare('UPDATE dispatch_contexts SET assignee_knotport_session_id = ? WHERE id = ?')
    .run(session, id)
  expect(named([], { handles: ['other'], knotportSessionId: session, sentAt: AT })).toEqual([id])
})

it('takes one for a sender that goes by several addresses, the newest', () => {
  const byAddress = dispatched('atlas', 0)
  const byTerminal = dispatched('terminal', 5)
  const session = testKnotportSessionId('worker-chat')
  const bySession = dispatched('structured-handle', 10)
  db.db
    .prepare('UPDATE dispatch_contexts SET assignee_knotport_session_id = ? WHERE id = ?')
    .run(session, bySession)
  const by = (minutes: number) => ({
    handles: ['atlas', 'terminal'],
    knotportSessionId: session,
    sentAt: AT + minutes * 60_000
  })
  expect(named([], by(4))).toEqual([byAddress])
  expect(named([], by(9))).toEqual([byTerminal])
  expect(named([], by(60))).toEqual([bySession])
})

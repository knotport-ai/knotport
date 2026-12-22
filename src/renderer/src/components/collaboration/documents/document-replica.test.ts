// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentReplica } from './document-replica'
import {
  TEST_ACCOUNT,
  TEST_TARGET,
  TestDocumentService,
  TestDrafts,
  testDocument
} from './document-replica-test-service'
import { replaceDocumentText } from './document-yjs'

const SETTLED_MS = 1_000

let service: TestDocumentService
let drafts: TestDrafts
const open: DocumentReplica[] = []

function start(store = drafts): DocumentReplica {
  const replica = new DocumentReplica(service.api(store), TEST_TARGET, TEST_ACCOUNT)
  open.push(replica)
  replica.start()
  return replica
}

async function settle(ms = SETTLED_MS): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

function type(replica: DocumentReplica, text: string): void {
  replaceDocumentText(replica.markdown, replica.markdown.length, 0, text)
}

beforeEach(() => {
  vi.useFakeTimers()
  service = new TestDocumentService()
  drafts = new TestDrafts()
})

afterEach(() => {
  for (const replica of open.splice(0)) {
    replica.dispose()
  }
  vi.useRealTimers()
})

describe('DocumentReplica', () => {
  it('loads the text and follows other people’s edits from a notice', async () => {
    service.writeAsPeer((text) => text.insert(0, 'Hello'))
    const replica = start()
    await settle(1)
    expect(replica.markdown.toString()).toBe('Hello')
    expect(replica.getSnapshot().phase).toBe('up-to-date')
    service.writeAsPeer((text) => text.insert(5, ' team'))
    service.notify()
    await settle(100)
    expect(replica.markdown.toString()).toBe('Hello team')
  })

  it('sends a burst of typing as one push and then has nothing queued', async () => {
    const replica = start()
    await settle(1)
    type(replica, 'a')
    type(replica, 'b')
    type(replica, 'c')
    expect(replica.getSnapshot().queued).toBe(3)
    await settle()
    expect(service.text()).toBe('abc')
    expect(service.pushedOperations).toHaveLength(1)
    expect(replica.getSnapshot().queued).toBe(0)
  })

  it('stays well inside the call budget while someone types for a minute', async () => {
    const replica = start()
    await settle(1)
    service.calls.length = 0
    for (let elapsed = 0; elapsed < 60_000; elapsed += 100) {
      type(replica, 'x')
      await settle(100)
    }
    expect(service.calls.length).toBeLessThan(120)
    await settle()
    expect(service.text()).toBe('x'.repeat(600))
  })

  it('retries a push whose answer was lost with the same ID and writes the text once', async () => {
    const replica = start()
    await settle(1)
    service.dropNextPushReply = true
    type(replica, 'Only once')
    await settle(200)
    expect(replica.getSnapshot().phase).toBe('offline')
    await settle(5_000)
    expect(new Set(service.pushedOperations).size).toBe(1)
    expect(service.pushedOperations.length).toBeGreaterThan(1)
    expect(service.text()).toBe('Only once')
    expect(replica.markdown.toString()).toBe('Only once')
    expect(replica.getSnapshot()).toMatchObject({ phase: 'up-to-date', queued: 0 })
  })

  it('keeps writing offline and replays the queue once after reconnecting', async () => {
    const replica = start()
    await settle(1)
    service.failure = { code: 'OFFLINE', status: 503 }
    type(replica, 'one ')
    await settle()
    expect(replica.getSnapshot().phase).toBe('offline')
    type(replica, 'two')
    service.failure = null
    window.dispatchEvent(new Event('online'))
    await settle()
    expect(service.text()).toBe('one two')
    expect(service.log).toHaveLength(2)
    expect(replica.getSnapshot()).toMatchObject({ phase: 'up-to-date', queued: 0 })
  })

  it('says it is offline as soon as the connection drops', async () => {
    const replica = start()
    await settle(1)
    service.failure = { code: 'OFFLINE', status: 503 }
    window.dispatchEvent(new Event('offline'))
    await settle(1)
    expect(replica.getSnapshot().phase).toBe('offline')
  })

  it('replays edits saved before the app closed', async () => {
    const first = start()
    await settle(1)
    service.failure = { code: 'OFFLINE', status: 503 }
    type(first, 'Written on the train')
    await settle()
    first.dispose()

    const offline = start()
    await settle(1)
    expect(offline.markdown.toString()).toBe('Written on the train')
    offline.dispose()

    service.failure = null
    const second = start()
    await settle()
    expect(second.markdown.toString()).toBe('Written on the train')
    expect(service.text()).toBe('Written on the train')
  })

  it('keeps refused edits as recovery text when the person may now only read', async () => {
    service.writeAsPeer((text) => text.insert(0, 'Agreed text. '))
    const replica = start()
    await settle(1)
    service.record = testDocument({ role: 'commenter', write: false })
    service.pushFailure = { code: 'FORBIDDEN', status: 403 }
    type(replica, 'My unsent line')
    await settle()
    expect(replica.getSnapshot()).toMatchObject({
      phase: 'blocked',
      queued: 1,
      recoveryText: 'My unsent line',
      document: { permissions: { comment: true, write: false } }
    })
    expect(replica.markdown.toString()).toBe('Agreed text. ')
    expect(drafts.updates).toHaveLength(1)
    expect(service.text()).toBe('Agreed text. ')
  })

  it('blanks the text and forgets the saved copy the moment access is lost', async () => {
    service.writeAsPeer((text) => text.insert(0, 'Confidential'))
    const replica = start()
    await settle(1)
    expect(drafts.checkpointed).not.toBeNull()
    service.failure = { code: 'NOT_FOUND', status: 404 }
    service.notify(['documents', 'activity'])
    await settle(100)
    expect(replica.getSnapshot()).toMatchObject({ phase: 'blocked', document: null })
    expect(replica.markdown.toString()).toBe('')
    expect(drafts.checkpointed).toBeNull()

    service.calls.length = 0
    await settle(60_000)
    expect(service.calls).toEqual([])

    service.failure = null
    service.notify(['documents', 'activity'])
    await settle(100)
    expect(replica.markdown.toString()).toBe('Confidential')
  })

  it('stays editable when the service asks it to slow down', async () => {
    const replica = start()
    await settle(1)
    service.pushFailure = { code: 'RATE_LIMITED', status: 429 }
    type(replica, 'Patience')
    await settle(200)
    expect(replica.getSnapshot()).toMatchObject({ phase: 'up-to-date', queued: 1 })
    service.pushFailure = null
    await settle(5_000)
    expect(service.text()).toBe('Patience')
  })
})

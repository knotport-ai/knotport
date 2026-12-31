import { describe, expect, it } from 'vitest'
import { botChatTreeWorkerIsWorking, type BotChatTreeWorker } from './bot-chat-tree'
import type { ChatTask } from './bot-chat-tasks'
import { chatTaskRun, type ChatTaskSessionFacts } from './bot-chat-task-run'

const WORKING: Pick<ChatTask, 'state'> = { state: { kind: 'working', with: [] } }

function worker(overrides: Partial<BotChatTreeWorker> & { key: string }): BotChatTreeWorker {
  return { title: overrides.key, state: 'running', startedAt: 1, ...overrides }
}

function run(
  workers: BotChatTreeWorker[],
  options: {
    chatLive?: 'replying' | 'needs-you' | 'idle'
    chatFacts?: ChatTaskSessionFacts
    facts?: Record<string, ChatTaskSessionFacts>
  } = {}
) {
  return chatTaskRun({
    task: WORKING,
    workers,
    chatLive: options.chatLive ?? 'idle',
    ...(options.chatFacts ? { chatFacts: options.chatFacts } : {}),
    workerFacts: (each) => (each.sessionId ? options.facts?.[each.sessionId] : undefined)
  })
}

describe('chatTaskRun', () => {
  it('runs only while a worker is mid-turn', () => {
    expect(run([worker({ key: 'a' })]).kind).toBe('running')
    // An In progress item with nothing live never spins: idle, done, failed and stopped workers.
    for (const ended of [
      worker({ key: 'idle', idle: true }),
      worker({ key: 'done', state: 'done' }),
      worker({ key: 'failed', state: 'failed' }),
      worker({ key: 'stopped', state: 'done', stopped: true })
    ]) {
      expect(run([ended]).kind).not.toBe('running')
    }
    expect(run([]).kind).toBe('quiet')
  })

  it('never spins or reads as stopped just because its chat replies', () => {
    const replying = { chatLive: 'replying' } as const
    expect(run([], replying).kind).toBe('quiet')
    expect(run([worker({ key: 'idle', idle: true })], replying).kind).toBe('quiet')
    expect(run([worker({ key: 'done', state: 'done' })], replying).kind).toBe('quiet')
    // A worker's own state still shows while the chat replies.
    expect(run([worker({ key: 'live' })], replying).kind).toBe('running')
    expect(run([worker({ key: 'failed', state: 'failed' })], replying).kind).toBe('failed')
  })

  it('says which agent failed to start when its only worker never ran', () => {
    expect(
      run([worker({ key: 'a', state: 'failed', agent: 'claude', neverStarted: true })])
    ).toEqual({ kind: 'failed', reason: { kind: 'start-failed', agent: 'claude' } })
  })

  it('reads an open worker resting after a usage-limit cut as stopped until the reset', () => {
    const resting = worker({ key: 'a', idle: true, agent: 'antigravity', sessionId: 's1' })
    expect(
      run([resting], {
        facts: {
          s1: {
            agent: 'antigravity',
            live: false,
            outcome: 'failure',
            failureKind: 'usageLimitReached',
            usageLimit: { at: 500, auto: false }
          }
        }
      })
    ).toEqual({
      kind: 'stopped',
      reason: { kind: 'usage-limit', agent: 'antigravity', at: 500, auto: false }
    })
  })

  it("names the chat's own start failure once its workers have ended", () => {
    expect(
      run([worker({ key: 'a', state: 'done', stopped: true })], {
        chatFacts: {
          agent: 'claude',
          live: false,
          outcome: 'failure',
          failureKind: 'providerStartFailed'
        }
      })
    ).toEqual({ kind: 'failed', reason: { kind: 'start-failed', agent: 'claude' } })
  })

  it('counts failed workers among several and says when they all ended without failing', () => {
    expect(
      run([worker({ key: 'a', state: 'failed' }), worker({ key: 'b', state: 'done' })])
    ).toEqual({ kind: 'failed', reason: { kind: 'workers-failed', failed: 1, total: 2 } })
    expect(
      run([worker({ key: 'a', state: 'done', stopped: true }), worker({ key: 'b', state: 'done' })])
    ).toEqual({ kind: 'stopped', reason: { kind: 'workers-ended' } })
  })

  it('stays quiet while a worker waits on the owner or its bot', () => {
    expect(
      run([worker({ key: 'a', state: 'needs-you' }), worker({ key: 'b', state: 'failed' })]).kind
    ).toBe('quiet')
    expect(run([worker({ key: 'a', state: 'asking-bot' })]).kind).toBe('quiet')
  })

  it('stays quiet while its only worker waits on a background task, as the chat counts it', () => {
    const waiting = worker({ key: 'a', waitsOnBackground: true })
    expect(botChatTreeWorkerIsWorking(waiting)).toBe(false)
    expect(run([waiting]).kind).toBe('quiet')
    // Its chat's own ended turn does not read as this work having stopped.
    const chatFacts = { agent: 'claude', live: false, outcome: 'interruption' } as const
    expect(run([waiting], { chatFacts }).kind).toBe('quiet')
    expect(run([waiting, worker({ key: 'b' })]).kind).toBe('running')
  })

  it('has nothing to show for an item that is not In progress', () => {
    expect(
      chatTaskRun({
        task: { state: { kind: 'waiting', on: null } },
        workers: [worker({ key: 'a', state: 'failed' })],
        chatLive: 'idle',
        workerFacts: () => undefined
      }).kind
    ).toBe('quiet')
  })
})

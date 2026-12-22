import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foldConsensus, type ConsensusEvent } from '../../shared/collab/consensus-ledger'
import type { WorkSignal } from '../../shared/collab/work-signal'
import type {
  ConflictQuestion,
  ConflictVerdict
} from '../people/private-copilot/private-copilot-conflict-evaluator'
import { CollabConflictDetector, type FoundConflict } from './collab-conflict-detector'
import { pairFingerprint, pairKey, signalSide } from './collab-conflict-pairs'
import { WorkSignalStore } from './work-signal-store'

const NOW = Date.parse('2026-12-01T00:00:00.000Z')

let signals: WorkSignalStore
let events: ConsensusEvent[]
let verdict: ConflictVerdict | null
const judgeConflict = vi.fn(async (_question: ConflictQuestion) => verdict)
const onConflict = vi.fn((_conflict: FoundConflict) => {})
const onAdjacent = vi.fn((_signal: WorkSignal, _note: string) => {})

function detector(
  limits: {
    maxEvaluationsPerWindowPerConversation?: number
    dailyMaxEvaluationsGlobal?: number
  } = {}
) {
  return new CollabConflictDetector({
    signalsOf: (projectId) => signals.list(projectId),
    consensusOf: () => foldConsensus(events),
    recentWritesOf: (paneKey) => (paneKey === 'a' ? ['src/host-id.ts', 'docs/x.md'] : []),
    evaluator: { judgeConflict },
    onConflict,
    onAdjacent,
    limits
  })
}

const set = (paneKey: string, assumes: string, projectId = 'p1'): WorkSignal =>
  signals.set({
    projectId,
    paneKey,
    sessionId: null,
    address: null,
    worktreeId: 'r1::/w',
    taskId: null,
    label: `Agent ${paneKey}`,
    intent: 'Work on host ids',
    touching: [],
    assumes: [assumes],
    state: 'editing'
  })

const collide = (a: WorkSignal, b: WorkSignal, quoteB = 'It is 16 long'): ConflictVerdict => ({
  verdict: 'conflict',
  question: 'How long is a host id?',
  partyA: a.id,
  partyB: b.id,
  quoteA: 'It is 22 long',
  quoteB,
  why: 'Both cannot hold.',
  boundary: 'validation',
  scopeA: [0],
  scopeB: []
})

const flush = () => vi.advanceTimersByTimeAsync(2_000)

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  signals = new WorkSignalStore()
  events = []
  verdict = { verdict: 'none' }
  vi.clearAllMocks()
})
afterEach(() => vi.useRealTimers())

describe('CollabConflictDetector', () => {
  it('costs nothing while nobody else is at work', async () => {
    const check = detector().signalSet(set('a', 'It is 22 long'))
    expect(check).toBe('idle')
    expect(vi.getTimerCount()).toBe(0)
    await flush()
    expect(judgeConflict).not.toHaveBeenCalled()
  })

  it('checks once for a burst, with the latest words', async () => {
    set('a', 'It is 22 long')
    const subject = detector()
    subject.signalSet(set('b', 'first draft'))
    expect(subject.signalSet(set('b', 'It is 16 long'))).toBe('queued')
    await flush()
    expect(judgeConflict).toHaveBeenCalledTimes(1)
    const [question] = judgeConflict.mock.calls[0] ?? []
    expect(question?.participants.map((entry) => entry.text)).toEqual([
      'Work on host ids\nIt is 16 long',
      'Work on host ids\nIt is 22 long'
    ])
  })

  it('reports a conflict with the files the model picked from each side', async () => {
    const a = set('a', 'It is 22 long')
    const b = set('b', 'It is 16 long')
    verdict = collide(a, b)
    detector().signalSet(b)
    await flush()
    expect(onConflict.mock.calls[0]?.[0]).toMatchObject({
      quoteA: 'It is 22 long',
      quoteB: 'It is 16 long',
      filesIn: ['src/host-id.ts'],
      filesOut: ['docs/x.md']
    })
  })

  it('only tells the newer agent when a quote is not what the side wrote', async () => {
    const a = set('a', 'It is 22 long')
    const b = set('b', 'It is 16 long')
    verdict = collide(a, b, 'It is 12 long')
    detector().signalSet(b)
    await flush()
    expect(onConflict).not.toHaveBeenCalled()
    expect(onAdjacent).toHaveBeenCalledExactlyOnceWith(b, 'How long is a host id?')
  })

  it('passes an adjacent note to the newer agent and nothing else', async () => {
    set('a', 'It is 22 long')
    const b = set('b', 'It is 16 long')
    verdict = { verdict: 'adjacent', note: 'Same module' }
    detector().signalSet(b)
    await flush()
    expect(onAdjacent).toHaveBeenCalledExactlyOnceWith(b, 'Same module')
    expect(onConflict).not.toHaveBeenCalled()
  })

  it('drops an answer about words that changed while it was being made', async () => {
    const a = set('a', 'It is 22 long')
    const b = set('b', 'It is 16 long')
    judgeConflict.mockImplementationOnce(async () => {
      set('b', 'It is 22 long after all')
      return collide(a, b)
    })
    detector().signalSet(b)
    await flush()
    expect(onConflict).not.toHaveBeenCalled()
  })

  it('leaves a pair the owner called no conflict alone until either side changes', async () => {
    const a = set('a', 'It is 22 long')
    const b = set('b', 'It is 16 long')
    const party = (id: string) => ({
      kind: 'signal' as const,
      id,
      label: id,
      stance: '',
      paneKey: null,
      address: null,
      taskId: null
    })
    const head = { v: 1 as const, at: new Date(NOW).toISOString(), source: null, id: 'c_1' }
    events = [
      {
        ...head,
        seq: 1,
        authority: 'bot',
        op: 'challenge',
        needsYou: null,
        gates: [],
        challenge: {
          question: 'q',
          why: '',
          boundary: '',
          proposal: null,
          parties: [party(a.id), party(b.id)],
          refs: [],
          pairKey: pairKey(a.id, b.id),
          fingerprint: pairFingerprint(signalSide(a), signalSide(b))
        }
      },
      {
        ...head,
        seq: 2,
        authority: 'owner',
        op: 'resolve',
        resolution: 'not_conflict',
        claim: null,
        note: null
      }
    ]
    const subject = detector()
    subject.signalSet(set('b', 'It is 16 long'))
    await flush()
    expect(judgeConflict).not.toHaveBeenCalled()
    subject.signalSet(set('b', 'It is 12 long'))
    await flush()
    expect(judgeConflict).toHaveBeenCalledTimes(1)
  })

  it('skips checks over the minute and the daily limit', async () => {
    set('a', 'It is 22 long')
    const perMinute = detector({ maxEvaluationsPerWindowPerConversation: 1 })
    for (const words of ['one', 'two']) {
      perMinute.signalSet(set('b', words))
      await flush()
    }
    expect(judgeConflict).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    perMinute.signalSet(set('b', 'three'))
    await flush()
    expect(judgeConflict).toHaveBeenCalledTimes(2)

    judgeConflict.mockClear()
    const perDay = detector({ dailyMaxEvaluationsGlobal: 1 })
    perDay.signalSet(set('b', 'four'))
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    perDay.signalSet(set('b', 'five'))
    await flush()
    expect(judgeConflict).toHaveBeenCalledTimes(1)
  })

  it('looks again after a check that was already running', async () => {
    set('a', 'It is 22 long')
    const first = Promise.withResolvers<ConflictVerdict | null>()
    judgeConflict.mockImplementationOnce(() => first.promise)
    const subject = detector()
    subject.signalSet(set('b', 'one'))
    await flush()
    subject.signalSet(set('b', 'two'))
    await flush()
    expect(judgeConflict).toHaveBeenCalledTimes(1)
    first.resolve({ verdict: 'none' })
    await flush()
    await flush()
    expect(judgeConflict).toHaveBeenCalledTimes(2)
  })

  it('treats an unreadable answer or a failed call as no conflict', async () => {
    set('a', 'It is 22 long')
    const subject = detector()
    verdict = null
    subject.signalSet(set('b', 'one'))
    await flush()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    judgeConflict.mockRejectedValueOnce(new Error('offline'))
    subject.signalSet(set('b', 'two'))
    await flush()
    expect(onConflict).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})

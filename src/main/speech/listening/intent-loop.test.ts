import { afterEach, expect, it, vi } from 'vitest'
import {
  parseListeningDecision,
  type ListeningDecision,
  type ListeningLoopEvent
} from '../../../shared/speech/listening'
import type { ListeningUtterance } from '../../../shared/speech/listening-protocol'
import type { Evaluate } from './evaluator'
import { createIntentLoop } from './intent-loop'

const speech = (
  segment: number,
  text = 'Speech',
  final = true,
  revision = 1
): ListeningUtterance => ({
  kind: 'utterance',
  epoch: 1,
  segment,
  text,
  final,
  revision,
  speaker: 'remote'
})
const tip = { reason: 'Compare the reports', draft: 'Compare', task: 'Review the reports' }
function fixture(provisional = false) {
  vi.useFakeTimers()
  const events: ListeningLoopEvent[] = []
  const evaluate = vi.fn<Evaluate>().mockImplementation(async (input) => {
    const offset = input.transcript.at(-1)!.offset!
    return { action: 'answer', evidence: [offset, offset], tip: { reason: 'Result', draft: '' } }
  })
  const trace = vi.fn()
  const loop = createIntentLoop({
    evaluate,
    provisional,
    trace,
    emit: (event) => events.push(event)
  })
  const commits = () => events.flatMap((event) => (event.commit ? [event.commit] : []))
  return { loop, events, commits, evaluate, trace }
}
afterEach(() => {
  vi.useRealTimers()
})

it('preserves a failed range and advances through contiguous classifications on retry', async () => {
  const { loop, evaluate, commits, events } = fixture()
  evaluate.mockRejectedValueOnce(new Error('transient'))
  loop.hear(speech(1, 'First'))
  loop.hear(speech(2, 'Independent'))
  await vi.advanceTimersByTimeAsync(0)
  expect(loop.offsets).toEqual({ cursor: 2, evaluatedOffset: 0, actedOffset: 2 })
  expect(events.at(-1)?.stage).toBe('unavailable')
  loop.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(evaluate.mock.calls[2]![0].transcript.map((entry) => entry.text)).toEqual(['First'])
  expect(loop.offsets).toEqual({ cursor: 2, evaluatedOffset: 2, actedOffset: 2 })
  expect(commits()).toHaveLength(2)
})
it('keeps the goal for overlap and refinement while another goal starts during delegated work', async () => {
  const { loop, evaluate, commits } = fixture()
  evaluate
    .mockResolvedValueOnce({ action: 'wait', evidence: [1, 1] })
    .mockResolvedValueOnce({ action: 'propose', tip, evidence: [1, 2] })
  loop.hear(speech(1))
  loop.hear(speech(2))
  loop.hear(speech(2, 'replay', true, 3))
  await vi.advanceTimersByTimeAsync(0)
  const id = commits()[0]!.intentId
  evaluate.mockResolvedValueOnce({
    action: 'propose',
    tip: { ...tip, task: 'Compare costs' },
    evidence: [2, 3]
  })
  loop.hear(speech(3))
  await vi.advanceTimersByTimeAsync(0)
  expect(commits()[1]).toMatchObject({ intentId: id, version: 2, action: 'refine' })
  loop.history({ userMessages: [], delegated: [id] })
  evaluate.mockResolvedValueOnce({
    action: 'refine',
    priorIntentId: id,
    tip: { ...tip, task: 'Add dates' },
    evidence: [4, 4]
  })
  loop.hear(speech(4))
  loop.hear(speech(5, 'New goal'))
  await vi.advanceTimersByTimeAsync(0)
  expect(evaluate.mock.calls[3]![0].suggestions[0]).toMatchObject({
    delegated: true,
    editable: false
  })
  expect(commits()[2]).toMatchObject({ intentId: id, version: 3 })
  expect(commits()[3]!.intentId).not.toBe(id)
  evaluate.mockResolvedValueOnce({ action: 'cancel-proposal', priorIntentId: id, evidence: [6, 6] })
  loop.hear(speech(6))
  await vi.advanceTimersByTimeAsync(0)
  expect(commits()).toHaveLength(4)
})
it('cancels stale speculative work and dispatches a final without waiting for it', async () => {
  const { loop, evaluate, commits } = fixture(true)
  const late = Promise.withResolvers<ListeningDecision>()
  evaluate.mockReturnValueOnce(late.promise).mockReturnValueOnce(late.promise)
  loop.hear(speech(1, 'Partial', false))
  loop.hear(speech(1, 'New partial', false, 2))
  expect(evaluate.mock.calls[0]![1].aborted).toBe(true)
  loop.hear(speech(1, 'Final', true, 3))
  expect(evaluate.mock.calls[1]![1].aborted).toBe(true)
  expect(evaluate.mock.calls[2]![0].provisional).toBeUndefined()
  late.resolve({ action: 'propose', tip, evidence: [1, 1] })
  await vi.advanceTimersByTimeAsync(0)
  expect(commits().map((item) => item.action)).toEqual(['answer'])
})
it('confirms exact provisional evidence only on final and fences track, epoch and rollback', async () => {
  const { loop, evaluate, commits } = fixture(true)
  loop.hear(speech(1, 'Same', false))
  await vi.advanceTimersByTimeAsync(0)
  expect(commits()).toEqual([])
  loop.hear(speech(1, 'Same', true, 2))
  await vi.advanceTimersByTimeAsync(0)
  expect(evaluate).toHaveBeenCalledOnce()
  expect(commits()).toHaveLength(1)
  loop.hear({ ...speech(1), speaker: 'local-mic' })
  loop.hear({ ...speech(1), epoch: 2 })
  loop.hear(speech(2, 'Stale'))
  await vi.advanceTimersByTimeAsync(0)
  expect(loop.offsets.cursor).toBe(3)
  const disabled = fixture()
  disabled.loop.hear(speech(1, 'Private', false))
  expect(disabled.evaluate).not.toHaveBeenCalled()
})
it('drains every final after a slow request and bounds the transcript window', async () => {
  const { loop, evaluate } = fixture()
  const first = Promise.withResolvers<ListeningDecision>()
  evaluate.mockReturnValueOnce(first.promise)
  for (let i = 1; i <= 25; i++) {
    loop.hear(speech(i, 'a'.repeat(800)))
  }
  expect(evaluate).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(31000)
  expect(evaluate.mock.calls[0]![1].aborted).toBe(false)
  first.resolve({ action: 'ignore', evidence: [1, 1] })
  await vi.advanceTimersByTimeAsync(0)
  expect(evaluate).toHaveBeenCalledTimes(25)
  expect(evaluate.mock.calls[24]![0].transcript).toHaveLength(20)
  expect(evaluate.mock.calls[24]![0].transcript[0]!.text).toHaveLength(600)
  await vi.advanceTimersByTimeAsync(180001)
  loop.hear(speech(26, 'Fresh'))
  expect(evaluate.mock.calls[25]![0].transcript).toHaveLength(1)
})
it.each(['cancel', 'dispose'] as const)('drops late output after %s', async (mode) => {
  const { loop, evaluate, commits } = fixture()
  const first = Promise.withResolvers<ListeningDecision>()
  evaluate.mockReturnValueOnce(first.promise)
  loop.hear(speech(1))
  loop[mode]()
  first.resolve({ action: 'propose', tip, evidence: [1, 1] })
  await vi.advanceTimersByTimeAsync(0)
  expect(evaluate.mock.calls[0]![1].aborted).toBe(true)
  expect(commits()).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})
it('parses structured decisions without executable instructions or ambient authorization', () => {
  for (const action of [
    'answer',
    'clarify',
    'propose',
    'refine',
    'wait',
    'ignore',
    'cancel-proposal'
  ]) {
    const input = {
      action,
      evidence: [1, 2],
      reason: 'Result',
      draft: 'Review',
      priorIntentId: 'example'
    }
    expect(parseListeningDecision(JSON.stringify(input))?.action).toBe(action)
  }
  for (const patch of [
    { action: 'execute' },
    { action: 'refine' },
    { evidence: [2, 1] },
    { evidence: [0, 1] },
    { task: '/run' },
    { draft: '/start' }
  ]) {
    expect(
      parseListeningDecision(
        JSON.stringify({ action: 'propose', tip, ...tip, evidence: [1, 1], ...patch })
      )
    ).toBeNull()
  }
})

it('retains timed out and invalid evidence until a valid retry closes the gap', async () => {
  const { loop, evaluate, events } = fixture()
  evaluate
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce({ action: 'ignore', evidence: [1, 2] })
  loop.hear(speech(1))
  await vi.advanceTimersByTimeAsync(65000)
  expect(events.at(-1)?.stage).toBe('timeout')
  expect(loop.offsets.evaluatedOffset).toBe(0)
  loop.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(loop.offsets.evaluatedOffset).toBe(0)
  loop.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(loop.offsets.evaluatedOffset).toBe(1)
})

it('discards a prepared answer when the evidence changes or the chat gets a new turn', async () => {
  const { loop, evaluate, commits } = fixture(true)
  loop.hear(speech(1, 'One', false))
  await vi.advanceTimersByTimeAsync(0)
  loop.hear(speech(1, 'Two', true, 2))
  await vi.advanceTimersByTimeAsync(0)
  loop.hear(speech(2, 'Three', false))
  await vi.advanceTimersByTimeAsync(0)
  loop.history({ userMessages: [{ text: 'Consider costs', timestamp: Date.now() }], delegated: [] })
  loop.hear(speech(2, 'Three', true, 2))
  await vi.advanceTimersByTimeAsync(0)
  expect(evaluate).toHaveBeenCalledTimes(4)
  expect(commits()).toHaveLength(2)
})

it('withdraws only an unsubmitted draft and suppresses repeated proposals', async () => {
  const { loop, evaluate, commits, trace } = fixture()
  evaluate.mockResolvedValueOnce({ action: 'propose', tip, evidence: [1, 1] })
  loop.hear(speech(1))
  await vi.advanceTimersByTimeAsync(0)
  const priorIntentId = commits()[0]!.intentId
  evaluate
    .mockResolvedValueOnce({ action: 'propose', tip, evidence: [2, 2] })
    .mockResolvedValueOnce({ action: 'cancel-proposal', priorIntentId, evidence: [3, 3] })
  loop.hear(speech(2))
  loop.hear(speech(3))
  await vi.advanceTimersByTimeAsync(0)
  expect(trace).toHaveBeenCalledWith('idempotency-hit')
  expect(commits().map((commit) => commit.action)).toEqual(['propose', 'cancel-proposal'])
  expect(commits()[1]?.intentId).toBe(priorIntentId)
})

it('does not resend canceled speech with a queued independent request', async () => {
  const { loop, evaluate } = fixture()
  evaluate.mockReturnValueOnce(new Promise(() => {}))
  loop.hear(speech(1, 'Canceled turn'))
  loop.hear(speech(2, 'Independent turn'))
  loop.cancel()
  await vi.advanceTimersByTimeAsync(0)
  expect(evaluate.mock.calls[1]![0].transcript.map((item) => item.text)).toEqual([
    'Independent turn'
  ])
  expect(loop.offsets.evaluatedOffset).toBe(2)
})

it('preserves a reviewable room task through overlap and a later refinement', async () => {
  const { loop, evaluate, commits, events } = fixture()
  evaluate.mockImplementationOnce(async (_, __, ___, progress) => {
    progress?.('Compare')
    expect(commits()).toHaveLength(0)
    return { action: 'propose', tip, evidence: [1, 1] }
  })
  loop.hear({ ...speech(1), roomMic: true, speaker: 'unassigned' })
  await vi.advanceTimersByTimeAsync(0)
  expect(events).toContainEqual({ kind: 'intent', stage: 'evaluating', replyPreview: 'Compare' })
  const first = commits()[0]!
  expect(first.tip?.task).toBe(tip.task)
  evaluate.mockResolvedValueOnce({
    action: 'refine',
    tip: { ...tip, task: 'Compare both costs' },
    evidence: [2, 2],
    priorIntentId: first.intentId
  })
  loop.hear({ ...speech(2), roomMic: true, speaker: 'unassigned' })
  await vi.advanceTimersByTimeAsync(0)
  expect(commits()[1]).toMatchObject({
    intentId: first.intentId,
    version: 2,
    tip: { task: 'Compare both costs' }
  })
})

import { describe, expect, it } from 'vitest'
import type { NativeChatMessage, NativeChatToolCallBlock } from '../../native-chat-types'
import type { NativeChatLiveLine } from '../row-content/native-chat-live-line'
import {
  NO_NATIVE_CHAT_LIVE_STEPS,
  isNativeChatCallUnderWay,
  nativeChatCallSeconds,
  nativeChatLiveSteps,
  nativeChatRowOnlyRunsCalls
} from './native-chat-live-steps'
import { nativeChatLoaderState } from './native-chat-loader-state'
import { describeNativeChatTurnFoot } from './native-chat-turn-foot-status'

function call(
  callId: string,
  state: NativeChatToolCallBlock['state'],
  times: Pick<NativeChatToolCallBlock, 'startedAt' | 'completedAt'> = {}
): NativeChatToolCallBlock {
  return { type: 'tool-call', name: 'Bash', input: { command: callId }, callId, state, ...times }
}

function row(id: string, blocks: NativeChatMessage['blocks']): NativeChatMessage {
  return { id, role: 'tool', source: 'transcript', timestamp: 1_000, blocks }
}

const working: NativeChatLiveLine = {
  thinking: false,
  stopping: false,
  activityText: null,
  waitingFor: null,
  reasoning: null
}
const thinking: NativeChatLiveLine = { ...working, thinking: true }
const foot = (input: Partial<Parameters<typeof describeNativeChatTurnFoot>[0]>) =>
  describeNativeChatTurnFoot({
    line: working,
    awaiting: null,
    steps: NO_NATIVE_CHAT_LIVE_STEPS,
    turnStartedAt: 1_000,
    ...input
  })

describe('nativeChatLoaderState', () => {
  it.each([
    ['success', 'done'],
    ['failure', 'error'],
    ['cancellation', 'stopped'],
    ['superseded', 'stopped'],
    ['interruption', 'stopped'],
    ['unconfirmed', 'stopped'],
    [null, 'stopped'],
    [undefined, 'stopped']
  ] as const)('settles a turn that ended in %s as %s', (verdict, state) => {
    expect(nativeChatLoaderState({ kind: 'settled', verdict })).toBe(state)
  })

  it('waits for a person, a retry and a queued or offline run', () => {
    expect(nativeChatLoaderState({ kind: 'awaiting-person' })).toBe('waiting')
    expect(
      nativeChatLoaderState({
        kind: 'live',
        label: { source: 'retry', retry: { kind: 'rate_limited', attempt: 1, maxAttempts: 5 } }
      })
    ).toBe('waiting')
    expect(nativeChatLoaderState({ kind: 'run', stage: 'queued' })).toBe('waiting')
    expect(nativeChatLoaderState({ kind: 'run', stage: 'offline' })).toBe('waiting')
    expect(nativeChatLoaderState({ kind: 'run', stage: 'working' })).toBe('working')
  })
})

describe('nativeChatLiveSteps', () => {
  it('reads running, ended and failed calls of the live turn only', () => {
    const rows = [
      row('old', [call('old', 'failed', { startedAt: 1, completedAt: 9_000 })]),
      row('a', [call('a', 'completed', { startedAt: 1_000, completedAt: 4_000 })]),
      row('b', [call('b', 'failed', { startedAt: 4_000, completedAt: 5_500 })]),
      row('c', [call('c', 'running', { startedAt: 6_000 }), call('d', 'running')])
    ]
    const steps = nativeChatLiveSteps(rows, (index) => index > 0)
    expect(steps.running.map(({ callId }) => callId)).toEqual(['c', 'd'])
    expect([steps.lastEndedAt, steps.failed]).toEqual([5_500, 1])
  })

  it('counts whole seconds between the two ends the host saw', () => {
    expect(nativeChatCallSeconds({ startedAt: 1_000, completedAt: 4_900 })).toBe(3)
    expect(nativeChatCallSeconds({ startedAt: 1_000, completedAt: 900 })).toBe(0)
    expect(nativeChatCallSeconds({ startedAt: 1_000 })).toBeNull()
  })

  it('knows a row that only runs calls', () => {
    const running = call('a', 'running')
    expect(isNativeChatCallUnderWay(running)).toBe(true)
    expect(nativeChatRowOnlyRunsCalls(row('a', [running]))).toBe(true)
    expect(nativeChatRowOnlyRunsCalls(row('a', [running, call('b', 'completed')]))).toBe(false)
    expect(nativeChatRowOnlyRunsCalls(row('a', []))).toBe(false)
  })
})

describe('describeNativeChatTurnFoot', () => {
  it('counts a step from the end of the one before it', () => {
    expect(foot({}).stepStartedAt).toBe(1_000)
    const steps = { running: [], lastEndedAt: 7_000, failed: 0 }
    expect(foot({ steps }).stepStartedAt).toBe(7_000)
    // A step of an earlier turn cannot begin this one.
    expect(foot({ steps, turnStartedAt: 8_000 }).stepStartedAt).toBe(8_000)
  })

  it('names one running tool and counts from its own start', () => {
    const running = [call('a', 'running', { startedAt: 3_000 })]
    expect(foot({ line: thinking, steps: { running, lastEndedAt: 2_000, failed: 0 } })).toEqual({
      label: { source: 'tool', call: running[0] },
      loader: 'working',
      stepStartedAt: 3_000
    })
  })

  it('shares the line between parallel tools', () => {
    const running = [
      call('a', 'running', { startedAt: 3_000 }),
      call('b', 'running', { startedAt: 3_400 })
    ]
    const status = foot({ steps: { running, lastEndedAt: null, failed: 0 } })
    expect(status.label).toEqual({ source: 'tools', count: 2 })
    expect(status.stepStartedAt).toBe(3_000)
  })

  it('puts an approval ahead of the tool it holds', () => {
    const steps = {
      running: [call('a', 'running', { startedAt: 3_000 })],
      lastEndedAt: null,
      failed: 0
    }
    expect(foot({ steps, awaiting: { kind: 'approval', since: 3_200 } })).toEqual({
      label: { source: 'awaiting', kind: 'approval' },
      loader: 'waiting',
      stepStartedAt: 3_200
    })
  })

  it("draws a thought as thinking under its own headline, from the thought's start", () => {
    const line = {
      ...thinking,
      activityText: 'Finding where the delay is set',
      reasoning: {
        message: { ...row('r1', []), timestamp: 5_000 },
        markdown: 'The delay is set in'
      }
    }
    expect(foot({ line, steps: { running: [], lastEndedAt: 4_000, failed: 0 } })).toMatchObject({
      label: { source: 'activity' },
      loader: 'thinking',
      stepStartedAt: 5_000
    })
  })

  it('shows no clock while stopping', () => {
    const line = { ...working, stopping: true }
    expect(foot({ line })).toMatchObject({ loader: 'working', stepStartedAt: null })
  })
})

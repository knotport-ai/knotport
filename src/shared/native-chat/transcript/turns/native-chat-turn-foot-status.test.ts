import { describe, expect, it } from 'vitest'
import type { NativeChatLiveLine } from '../row-content/native-chat-live-line'
import { nativeChatLoaderState } from './native-chat-loader-state'
import { NATIVE_CHAT_COMPACTING_ACTIVITY } from './native-chat-turn-status'
import { describeNativeChatTurnFoot, nativeChatFootThought } from './native-chat-turn-foot-status'

const working: NativeChatLiveLine = {
  thinking: false,
  stopping: false,
  activityText: null,
  waitingFor: null,
  reasoning: null
}
const foot = (line: Partial<NativeChatLiveLine>, awaiting: 'approval' | 'question' | null = null) =>
  describeNativeChatTurnFoot({ line: { ...working, ...line }, awaiting })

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

describe('describeNativeChatTurnFoot', () => {
  it('says that the agent thinks, else only that it works, whatever its steps are', () => {
    expect(foot({})).toEqual({ source: 'working' })
    expect(foot({ thinking: true })).toEqual({ source: 'thinking' })
    expect(foot({ thinking: true, activityText: 'Reading the list' })).toEqual({
      source: 'thinking'
    })
    expect(foot({ activityText: 'Finding where the delay is set' })).toEqual({ source: 'working' })
  })

  it('puts what it waits on a person for ahead of everything else', () => {
    expect(foot({}, 'approval')).toEqual({ source: 'awaiting', prompt: 'approval' })
    expect(foot({ waitingFor: 'Helper' }, 'question')).toEqual({
      source: 'awaiting',
      prompt: 'question'
    })
    // A prompt can outlast the live line it was asked in.
    expect(describeNativeChatTurnFoot({ line: null, awaiting: 'approval' })).toEqual({
      source: 'awaiting',
      prompt: 'approval'
    })
  })

  it('keeps the words of a wait, a retry and a stop', () => {
    const retry = { kind: 'rate_limited', attempt: 2, maxAttempts: 5 } as const
    expect(foot({ waitingFor: 'Helper' })).toEqual({ source: 'waiting', agentName: 'Helper' })
    expect(foot({ retry })).toEqual({ source: 'retry', retry })
    expect(foot({ stopping: true })).toEqual({ source: 'stopping' })
    expect(foot({ stopping: true, thinking: true })).toEqual({ source: 'stopping' })
    expect(foot({ retry, thinking: true })).toEqual({ source: 'retry', retry })
    expect(foot({ thinking: true, activityText: NATIVE_CHAT_COMPACTING_ACTIVITY })).toEqual({
      source: 'compacting'
    })
  })

  it('stands for the open thought only while it says so', () => {
    const reasoning = {
      message: { id: 't', role: 'reasoning', blocks: [], timestamp: 1, source: 'transcript' },
      markdown: 'Sort by date first.'
    } as const satisfies NativeChatLiveLine['reasoning']
    const line = { ...working, thinking: true, reasoning }
    expect(nativeChatFootThought({ line, awaiting: null })).toBe(reasoning)
    // The line says something else, so the thought keeps its row.
    expect(nativeChatFootThought({ line, awaiting: 'approval' })).toBeNull()
    expect(
      nativeChatFootThought({
        line: { ...line, activityText: NATIVE_CHAT_COMPACTING_ACTIVITY },
        awaiting: null
      })
    ).toBeNull()
    expect(nativeChatFootThought({ line: null, awaiting: null })).toBeNull()
  })
})

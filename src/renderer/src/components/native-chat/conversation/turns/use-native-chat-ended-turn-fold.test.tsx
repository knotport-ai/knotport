// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatStepDensity } from '../../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { useNativeChatEndedTurnFold } from './use-native-chat-ended-turn-fold'
import { useNativeChatHeldTurns } from './use-native-chat-held-turns'

afterEach(cleanup)

type Turns = {
  /** The turns at work, by a space. */
  running?: string
  atEnd?: boolean
  density?: NativeChatStepDensity
}

let transcripts = 0
/** The turns a chat keeps open, as its message list wires them. A row's id starts with its turn's. */
function openTurns(initial: Turns) {
  const transcriptKey = `chat-${(transcripts += 1)}`
  return renderHook(
    ({ running = '', atEnd = true, density = 'summary' }: Turns) => {
      const held = useNativeChatHeldTurns(transcriptKey, running.split(' ').filter(Boolean))
      const onRunToggled = useNativeChatEndedTurnFold(held, {
        density,
        turnKeyOfMessage: (messageId) => messageId.split(':')[0],
        isFollowingEnd: () => atEnd
      })
      return { open: [...held.expandedTurnIds], toggleTurn: held.toggleTurn, onRunToggled }
    },
    { initialProps: initial }
  )
}

describe("a turn's steps as it ends", () => {
  it('fold at once for a reader at the latest messages', () => {
    const { result, rerender } = openTurns({ running: 'a' })
    expect(result.current.open).toEqual(['a'])
    rerender({})
    expect(result.current.open).toEqual([])
  })

  it('stay as they are for a reader further up, until a turn begins or ends with them back', () => {
    const { result, rerender } = openTurns({ running: 'a' })
    rerender({ atEnd: false })
    expect(result.current.open).toEqual(['a'])
    // Coming back to the end folds nothing under the reader.
    rerender({})
    expect(result.current.open).toEqual(['a'])
    rerender({ running: 'b' })
    expect(result.current.open).toEqual(['b'])
  })

  it('stay open where the reader opened one of its runs, and fold where they closed it again', () => {
    const { result, rerender } = openTurns({ running: 'a' })
    act(() => result.current.onRunToggled('a:run', true))
    rerender({})
    expect(result.current.open).toEqual(['a'])

    rerender({ running: 'b' })
    act(() => result.current.onRunToggled('b:run', true))
    act(() => result.current.onRunToggled('b:other', true))
    act(() => result.current.onRunToggled('b:run', false))
    act(() => result.current.onRunToggled('b:other', false))
    rerender({})
    expect(result.current.open).toEqual(['a'])
  })

  it.each([
    ['once the first has ended', [{}, { running: 'b' }]],
    ['straight from the first, as a queued message does', [{ running: 'b' }]]
  ])('stay open where the reader opened a run as another turn starts %s', (_case, turns) => {
    const { result, rerender } = openTurns({ running: 'a' })
    act(() => result.current.onRunToggled('a:run', true))
    turns.forEach((props) => rerender(props))
    expect(result.current.open).toEqual(['a', 'b'])
    // It outlasts every later turn, and folds with one press when the reader is done.
    rerender({ running: 'c' })
    rerender({})
    expect(result.current.open).toEqual(['a'])
    act(() => result.current.toggleTurn('a'))
    rerender({ running: 'd' })
    expect(result.current.open).toEqual(['d'])
  })

  it('stay open where the reader opened a run after the turn ended', () => {
    const { result, rerender } = openTurns({ running: 'a' })
    rerender({ atEnd: false })
    act(() => result.current.onRunToggled('a:run', true))
    rerender({ running: 'b' })
    expect(result.current.open).toEqual(['a', 'b'])
  })

  it('show until the next turn begins when every step shows', () => {
    const density = 'every-step'
    const { result, rerender } = openTurns({ running: 'a', density })
    rerender({ density })
    expect(result.current.open).toEqual(['a'])
    rerender({ running: 'b', density })
    expect(result.current.open).toEqual(['b'])
    // A run the reader opened by hand is their own choice, not the setting's.
    act(() => result.current.onRunToggled('b:run', false))
    act(() => result.current.onRunToggled('b:run', true))
    rerender({ running: 'c', density })
    expect(result.current.open).toEqual(['b', 'c'])
  })

  it('fold one by one where several turns run at once', () => {
    const { result, rerender } = openTurns({ running: 'a b' })
    rerender({ running: 'b' })
    expect(result.current.open).toEqual(['b'])
    rerender({ running: 'b c' })
    act(() => result.current.onRunToggled('b:run', true))
    rerender({ running: 'c' })
    expect(result.current.open).toEqual(['b', 'c'])
  })

  it('stay until another turn starts, when every step shows and several run at once', () => {
    const density = 'every-step'
    const { result, rerender } = openTurns({ running: 'a b', density })
    rerender({ running: 'b', density })
    rerender({ density })
    expect(result.current.open).toEqual(['a', 'b'])
    rerender({ running: 'c', density })
    expect(result.current.open).toEqual(['c'])
  })

  it('open and fold again from the time bar', () => {
    const { result, rerender } = openTurns({ running: 'a' })
    act(() => result.current.toggleTurn('old'))
    rerender({})
    // The reader's own choice for another turn stands.
    expect(result.current.open).toEqual(['old'])
    act(() => result.current.toggleTurn('a'))
    expect(result.current.open).toEqual(['old', 'a'])
    act(() => result.current.toggleTurn('a'))
    expect(result.current.open).toEqual(['old'])
  })

  it('fold with one press where the turn is still held open', () => {
    const { result, rerender } = openTurns({ running: 'a' })
    rerender({ atEnd: false })
    act(() => result.current.toggleTurn('a'))
    expect(result.current.open).toEqual([])
  })
})

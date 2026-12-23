// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useNativeChatFootTurn } from './use-native-chat-foot-turn'

afterEach(cleanup)

const live: Parameters<typeof useNativeChatFootTurn>[0] = {
  transcriptKey: 'foot-a',
  working: true,
  liveTurnKey: 't1',
  latestTurnKey: 't1'
}

describe('useNativeChatFootTurn', () => {
  it('holds the live turn at the foot after it ends, until the next one begins', () => {
    const { result, rerender } = renderHook(useNativeChatFootTurn, { initialProps: live })
    expect(result.current.turnKey).toBe('t1')
    rerender({ ...live, working: false, liveTurnKey: undefined })
    expect(result.current.turnKey).toBe('t1')
    expect(result.current.expandedTurnIds.has('t1')).toBe(true)
    rerender({ ...live, liveTurnKey: 't2', latestTurnKey: 't2' })
    expect(result.current.turnKey).toBe('t2')
    expect(result.current.expandedTurnIds.has('t1')).toBe(false)
  })

  it('leaves an ended turn of a reopened chat under its prompt', () => {
    const { result } = renderHook(useNativeChatFootTurn, {
      initialProps: { ...live, transcriptKey: 'foot-b', working: false }
    })
    expect(result.current.turnKey).toBeUndefined()
  })

  it('folds and opens the turn it holds', () => {
    const { result } = renderHook(useNativeChatFootTurn, {
      initialProps: { ...live, transcriptKey: 'foot-c' }
    })
    act(() => result.current.toggleTurn('t1'))
    expect(result.current.expandedTurnIds.has('t1')).toBe(false)
    act(() => result.current.toggleTurn('t1'))
    expect(result.current.expandedTurnIds.has('t1')).toBe(true)
  })
})

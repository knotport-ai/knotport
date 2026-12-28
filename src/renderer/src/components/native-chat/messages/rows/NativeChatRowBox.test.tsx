// @vitest-environment happy-dom

import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeChatRowBox } from './NativeChatRowBox'

const NOW = 1_700_000_000_000

const opening = (root: HTMLElement): NodeListOf<Element> =>
  root.querySelectorAll('.native-chat-step-open')

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('NativeChatRowBox', () => {
  it('opens a run that has just begun and then rests', () => {
    const { container } = render(
      <NativeChatRowBox latestStepAt={() => NOW}>Running 1 command</NativeChatRowBox>
    )
    expect(opening(container)).toHaveLength(1)
    fireEvent.animationEnd(opening(container)[0]!)
    expect(opening(container)).toHaveLength(0)
  })

  it('does not replay a run scrolled into view or in a past turn', () => {
    const { container } = render(
      <>
        <NativeChatRowBox latestStepAt={() => NOW - 10_000}>Old</NativeChatRowBox>
        <NativeChatRowBox latestStepAt={() => null}>Settled</NativeChatRowBox>
      </>
    )
    expect(opening(container)).toHaveLength(0)
  })

  it('draws at once under reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {}
    }))
    const { container } = render(
      <NativeChatRowBox latestStepAt={() => NOW}>Running 1 command</NativeChatRowBox>
    )
    expect(opening(container)).toHaveLength(0)
  })
})

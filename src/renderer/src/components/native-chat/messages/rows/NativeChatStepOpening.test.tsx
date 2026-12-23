// @vitest-environment happy-dom

import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeChatRowBox, NativeChatStepOpening } from './NativeChatStepOpening'

const opening = (root: HTMLElement): NodeListOf<Element> =>
  root.querySelectorAll('.native-chat-step-open')

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('NativeChatStepOpening', () => {
  it('opens a step that has just ended and then rests', () => {
    const { container } = render(
      <NativeChatStepOpening endedAt={Date.now()} live>
        Ran tests
      </NativeChatStepOpening>
    )
    expect(opening(container)).toHaveLength(1)
    fireEvent.animationEnd(opening(container)[0]!)
    expect(opening(container)).toHaveLength(0)
  })

  it('does not replay a step scrolled into view, reloaded or in a past turn', () => {
    const { container } = render(
      <>
        <NativeChatStepOpening endedAt={Date.now() - 10_000} live>
          Old
        </NativeChatStepOpening>
        <NativeChatStepOpening endedAt={Date.now()} live={false}>
          Settled
        </NativeChatStepOpening>
        <NativeChatStepOpening endedAt={null} live>
          Unknown
        </NativeChatStepOpening>
      </>
    )
    expect(opening(container)).toHaveLength(0)
  })

  it('opens a new row once, not its lines as well', () => {
    const { container } = render(
      <NativeChatRowBox stepEndedAt={() => Date.now()}>
        <NativeChatStepOpening endedAt={Date.now()} live>
          Ran tests
        </NativeChatStepOpening>
      </NativeChatRowBox>
    )
    expect(opening(container)).toHaveLength(1)
    expect(opening(container)[0]?.getAttribute('data-gap')).toBe('row')
  })

  it('prints at once under reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {}
    }))
    const { container } = render(
      <NativeChatStepOpening endedAt={Date.now()} live>
        Ran tests
      </NativeChatStepOpening>
    )
    expect(opening(container)).toHaveLength(0)
  })
})

// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { NativeChatTurnFoot } from './NativeChatTurnFoot'
import { NativeChatWorkingStatus } from './NativeChatWorkingStatus'

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const working: NativeChatLiveLine = {
  thinking: false,
  stopping: false,
  activityText: 'Reading the planting list',
  waitingFor: null,
  reasoning: null
}

describe("the live turn's line at the foot", () => {
  const foot = (awaiting: 'approval' | 'question' | null, line: NativeChatLiveLine | null) => (
    <NativeChatTurnFoot
      line={line}
      awaiting={awaiting}
      joinsAbove={false}
      isFollowingEnd={() => true}
    />
  )

  it('says Working… beside a thin ring, with no seconds and no name for the step', () => {
    render(foot(null, working))
    const line = screen.getByRole('status')
    expect(line.textContent).toBe('Working…')
    const ring = line.querySelector('[data-native-chat-ring-spinner] svg')!
    expect(ring.getAttribute('viewBox')).toBe('0 0 14 14')
    expect(ring.querySelector('circle')!.getAttribute('stroke-width')).toBe('1.5')
    expect(ring.querySelector('path')!.getAttribute('stroke-width')).toBe('1.5')
  })

  it('names what it waits on a person for, beside the same ring', () => {
    const { rerender, container } = render(foot(null, working))
    const ring = container.querySelector('[data-native-chat-ring-spinner]')
    rerender(foot('approval', working))
    expect(screen.getByRole('status').textContent).toBe('Waiting for approval')
    expect(container.querySelector('[data-native-chat-ring-spinner]')).toBe(ring)
  })

  it('goes with the turn', () => {
    expect(render(foot(null, null)).container.innerHTML).toBe('')
  })
})

describe("a turn's time above its reply", () => {
  it('swaps its words in place as the turn ends, then toggles the steps', () => {
    const onToggleExpanded = vi.fn()
    const { container, rerender } = render(<NativeChatWorkingStatus startedAt={988_000} />)
    expect(container.textContent).toBe('Working for 12s')
    expect(container.querySelector('button')).toBeNull()
    rerender(
      <NativeChatWorkingStatus
        startedAt={988_000}
        workedSeconds={48}
        verdict="success"
        onToggleExpanded={onToggleExpanded}
      />
    )
    const bar = screen.getByRole('button', { expanded: false })
    // Its time and nothing else: no edited files, no failures.
    expect(bar.textContent).toBe('Worked for 48s')
    fireEvent.click(bar)
    expect(onToggleExpanded).toHaveBeenCalledOnce()
  })
})

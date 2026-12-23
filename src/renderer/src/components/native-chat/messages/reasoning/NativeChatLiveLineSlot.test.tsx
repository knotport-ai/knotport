// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { NativeChatLiveLineSlot } from './NativeChatLiveLineSlot'

vi.mock('./NativeChatTurnActivityLine', () => ({
  NativeChatTurnActivityLine: () => (
    <div data-native-chat-turn-activity="" aria-live="polite">
      Thinking
    </div>
  )
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked activity line never reads its line.
const LINE = {} as NativeChatLiveLine
const slot = (line: NativeChatLiveLine | null, working: boolean, replaced = false) => (
  <NativeChatLiveLineSlot line={line} working={working} replaced={replaced} />
)
const entrance = (root: HTMLElement): string | null | undefined =>
  root.querySelector('[data-live-line-entrance]')?.getAttribute('data-live-line-entrance')
const leaving = (root: HTMLElement): HTMLElement | null =>
  root.querySelector('.native-chat-live-line-leave')

let finish: () => void
beforeEach(() => {
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slot only awaits `finished`.
  const running = [{ finished } as unknown as Animation]
  HTMLElement.prototype.getAnimations = () => running
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
})

describe('NativeChatLiveLineSlot', () => {
  it('shows a line already running when the chat opens at once', () => {
    const { container } = render(slot(LINE, true))
    expect(entrance(container)).toBe('none')
  })

  it("delays a turn's first line but not its later ones", () => {
    const { container, rerender } = render(slot(null, false))
    rerender(slot(LINE, true))
    expect(entrance(container)).toBe('delayed')
    rerender(slot(null, true))
    rerender(slot(LINE, true))
    expect(entrance(container)).toBe('now')
    rerender(slot(null, false))
    rerender(slot(LINE, true))
    expect(entrance(container)).toBe('delayed')
  })

  it('closes the space with a silent copy, then removes it', async () => {
    const { container, rerender } = render(slot(LINE, true))
    rerender(slot(null, false))
    const copy = leaving(container)
    expect(copy?.getAttribute('aria-hidden')).toBe('true')
    expect(copy?.querySelector('[aria-live], [data-native-chat-turn-activity]')).toBeNull()
    await act(async () => finish())
    expect(leaving(container)).toBeNull()
  })

  it('never shows a line on its way out that the delay kept hidden', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { container, rerender } = render(slot(null, false))
    rerender(slot(LINE, true))
    rerender(slot(null, false))
    const copy = leaving(container)?.querySelector<HTMLElement>(':scope > div > div')
    expect(copy?.style.visibility).toBe('hidden')
  })

  it('leaves no copy when another row takes its place, motion is off, or the line returns', () => {
    const { container, rerender } = render(slot(LINE, true))
    rerender(slot(null, true, true))
    expect(leaving(container)).toBeNull()
    rerender(slot(LINE, true))
    rerender(slot(null, true))
    expect(leaving(container)).not.toBeNull()
    rerender(slot(LINE, true))
    expect(leaving(container)).toBeNull()
    HTMLElement.prototype.getAnimations = () => []
    rerender(slot(null, true))
    expect(leaving(container)).toBeNull()
  })
})

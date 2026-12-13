// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { FOCUSED_PANE_FLASH_MS } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { useAppStore } from '@/store'
import { BotItemView } from './BotItemView'
import { openBotItem, useBotItemOpenRequest } from './bot-item-open'

vi.mock('./use-bot-items', () => ({
  showBotItem: vi.fn(() => new Promise(() => {}))
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

const bot: Bot = makeTestBot({ id: 'pilot', name: 'Pilot', hostId: 'local' })

function Harness({ initialUid = null }: { initialUid?: string | null }): React.JSX.Element | null {
  const [openUid, setOpenUid] = useState<string | null>(initialUid)
  useBotItemOpenRequest(bot, setOpenUid)
  return openUid ? <BotItemView key={openUid} bot={bot} uid={openUid} /> : null
}

beforeEach(() => {
  vi.useFakeTimers()
  useAppStore.setState({ rightSidebarOpen: true, rightSidebarTab: 'bot-activity' })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('flashes and restarts pane-focus-rim-flash on repeated openBotItem calls for an already-open item', () => {
  const { container } = render(<Harness initialUid="item-1" />)
  const pane = container.querySelector<HTMLElement>('[data-bot-item-pane-uid="item-1"]')
  expect(pane).not.toBeNull()
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(false)

  act(() => {
    openBotItem(bot, 'item-1')
  })
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(true)

  // Advance partway through the first flash, then click again: class removal + re-add restarts the rim.
  act(() => {
    vi.advanceTimersByTime(1_000)
  })
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(true)

  const removeSpy = vi.spyOn(pane!.classList, 'remove')
  const addSpy = vi.spyOn(pane!.classList, 'add')
  act(() => {
    openBotItem(bot, 'item-1')
  })
  expect(removeSpy).toHaveBeenCalledWith('pane-focus-rim-flash')
  expect(addSpy).toHaveBeenCalledWith('pane-focus-rim-flash')

  // Past the first flash's 1,500ms deadline, the restarted second flash is still active.
  act(() => {
    vi.advanceTimersByTime(600)
  })
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(true)

  // Clears once the second flash's full 1,500ms elapses.
  act(() => {
    vi.advanceTimersByTime(FOCUSED_PANE_FLASH_MS - 600)
  })
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(false)

  // Subsequent click after completion triggers the flash again.
  act(() => {
    openBotItem(bot, 'item-1')
  })
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(true)
})

it('consumes a pending rim flash when BotItemView mounts after openBotItem, ignoring flashable=false views', () => {
  const popover = render(<BotItemView bot={bot} uid="item-2" flashable={false} />)
  expect(popover.container.querySelector('[data-bot-item-pane-uid]')).toBeNull()

  const panel = render(<Harness initialUid={null} />)
  act(() => {
    openBotItem(bot, 'item-2')
  })

  const pane = panel.container.querySelector<HTMLElement>('[data-bot-item-pane-uid="item-2"]')
  expect(pane).not.toBeNull()
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(true)

  act(() => {
    vi.advanceTimersByTime(FOCUSED_PANE_FLASH_MS)
  })
  expect(pane!.classList.contains('pane-focus-rim-flash')).toBe(false)
})

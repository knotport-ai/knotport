// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as hosts from '@/lib/bot-hosts'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { chatTreeRead } from '../use-bot-chat-tree'
import { BotItemHeader } from './BotItemHeader'

const BOT = makeTestBot()
const ITEM = makeTestBotItem(12)

function Header() {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  return (
    <TooltipProvider>
      <div ref={scrollRef}>
        <BotItemHeader
          bot={BOT}
          item={ITEM}
          chatTitle="Home Chat"
          deleted={false}
          onStatus={() => {}}
          snoozing={{ snooze: () => {}, pick: () => {}, dialog: null }}
          scrollRef={scrollRef}
        />
      </div>
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each([
  ['Save', () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))],
  ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
  ['Escape', () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })]
])('returns focus to the status menu button after renaming ends with %s', async (_, end) => {
  vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({})
  vi.spyOn(chatTreeRead, 'request').mockImplementation(() => {})
  render(<Header />)
  const button = screen.getByRole('button', { name: /In progress|Working|Needs you|Waiting/ })
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename item' }))
  const input = await screen.findByRole('textbox', { name: 'Rename item' })
  // Let the closed menu hand focus over before the dialog ends.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  act(() => input.focus())
  fireEvent.change(input, { target: { value: 'A clearer title' } })
  end()
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await vi.waitFor(() => expect(document.activeElement).toBe(button))
})

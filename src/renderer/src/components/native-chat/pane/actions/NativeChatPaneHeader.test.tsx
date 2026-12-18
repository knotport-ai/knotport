// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../../../../shared/bot-types'
import { makeTestBot } from '../../../../../../shared/bots/bot.test-fixture'
import { NativeChatPaneHeader } from './NativeChatPaneHeader'

const split = vi.hoisted(() => vi.fn())
vi.mock('./use-structured-chat-pane-actions', () => ({
  useStructuredChatPaneActions: (_tabId: string, _worktreeId: string, groupId: string) => ({
    onSplitRight: (trigger: HTMLElement) => split(groupId, trigger)
  })
}))
vi.mock('@/lib/focused-chat-workers', () => ({ useFocusedChatWorkers: () => ({ workers: [] }) }))
const botPane = vi.hoisted((): { bot: Bot | null; running: number } => ({ bot: null, running: 0 }))
vi.mock('../../../bots/bot-workspace', () => ({ useBotForChatTab: () => botPane.bot }))
// The real status reads the bot's chat tree; like it, this one renders nothing while no work runs.
vi.mock('../../../bots/BotChatActivityStatus', () => ({
  BotChatActivityStatus: () =>
    botPane.running > 0 ? <div data-bot-chat-activity="">{botPane.running} running</div> : null
}))

afterEach(() => {
  cleanup()
  botPane.bot = null
  botPane.running = 0
})

it('keeps floating actions with their own pane without a tab strip or a second title', () => {
  render(
    <TooltipProvider>
      {['left', 'right'].map((groupId) => (
        <section key={groupId} aria-label={groupId}>
          <NativeChatPaneHeader
            tabId={groupId}
            worktreeId="project"
            groupId={groupId}
            nativeChat={{ sessionId: groupId, agent: 'claude' }}
            focused={groupId === 'right'}
            colorScheme="light"
          />
        </section>
      ))}
    </TooltipProvider>
  )
  const buttons = screen.getAllByRole('button', { name: 'Split right' })
  expect(buttons).toHaveLength(2)
  for (const button of buttons) {
    const overlay = button.closest('[data-native-chat-floating-actions][data-chromeless]')
    expect(overlay).not.toBeNull()
    expect(overlay?.querySelector('.pane-title-text')).toBeNull()
    fireEvent.click(button)
    expect(split).toHaveBeenLastCalledWith(
      button.closest('section')?.getAttribute('aria-label'),
      button
    )
  }
})

it('keeps the actions in order and navigates enabled buttons within this pane', () => {
  const open = vi.fn()
  const scene = (focused: boolean, disabled: boolean) => (
    <TooltipProvider>
      <NativeChatPaneHeader
        tabId="chat"
        worktreeId="project"
        groupId="group"
        nativeChat={{ sessionId: 'chat', agent: 'claude' }}
        focused={focused}
        colorScheme="dark"
        handOff={{ open, disabled }}
      />
    </TooltipProvider>
  )
  const { rerender } = render(scene(true, true))
  const buttons = screen.getAllByRole('button')
  expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
    'Hand off to agent',
    'View changed files',
    'Browse files',
    'Open terminal',
    'Split right',
    'Chat settings'
  ])
  const [handoff, changes, browse, terminal, , settings] = buttons
  expect(handoff).toHaveProperty('disabled', true)
  changes.focus()
  fireEvent.keyDown(changes, { key: 'ArrowLeft' })
  expect(document.activeElement).toBe(settings)
  fireEvent.keyDown(settings, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(changes)
  browse.focus()
  fireEvent.keyDown(browse, { key: 'ArrowRight', metaKey: true })
  expect(document.activeElement).toBe(browse)
  fireEvent.keyDown(browse, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(terminal)
  rerender(scene(true, false))
  fireEvent.click(handoff)
  expect(open).toHaveBeenCalledOnce()
  rerender(scene(false, false))
  expect(screen.queryByRole('button', { name: 'Hand off to agent' })).toBeNull()
  expect(screen.getAllByRole('button')).toHaveLength(5)
})

it('gives a narrow bot pane its second row only while an activity chip shows', () => {
  const css = readFileSync('src/renderer/src/assets/terminal.css', 'utf8')
  const narrow = css.slice(css.indexOf('@container native-chat-pane (max-width: 360px) {'))
  const block = narrow.slice(narrow.indexOf('{') + 1, narrow.indexOf('\n}\n'))
  const [grid, actionsRow, inset] = Array.from(block.matchAll(/([^{}]+)\{([^{}]*)\}/g), (rule) => ({
    selector: rule[1].trim().replace(/\s+/g, ' '),
    body: rule[2]
  }))
  expect(grid.body).toMatch(/grid-template-rows: 34px 34px;[^]*height: 68px;/)
  expect(actionsRow.body).toContain('grid-row: 2;')
  expect(inset.body).toContain('padding-top: calc(10 * var(--spacing) - 26px);')

  botPane.bot = makeTestBot()
  const scene = () => (
    <TooltipProvider>
      <div>
        <NativeChatPaneHeader
          tabId="chat"
          worktreeId="project"
          groupId="group"
          nativeChat={{ sessionId: 'chat', agent: 'claude' }}
          focused
          colorScheme="light"
          handOff={{ open: vi.fn(), disabled: false }}
        />
        <div>
          <div className="native-chat-transcript-inset" />
        </div>
      </div>
    </TooltipProvider>
  )
  const { container, rerender } = render(scene())
  const header = () => container.querySelector('.pane-title-bar[data-bot-chat-header]')!
  const narrowLayout = () => ({
    grid: header().matches(grid.selector),
    actionsRow: header().querySelector('.pane-title-actions')!.matches(actionsRow.selector),
    inset: container.querySelector('.native-chat-transcript-inset')!.matches(inset.selector)
  })
  // Idle: one row and the full inset, as at any other width.
  expect(narrowLayout()).toEqual({ grid: false, actionsRow: false, inset: false })

  botPane.running = 2
  rerender(scene())
  expect(narrowLayout()).toEqual({ grid: true, actionsRow: true, inset: true })
  // The chip fills row one; the six actions move together to row two.
  const [chip, actions] = Array.from(header().children)
  expect(chip.matches('[data-bot-chat-activity]')).toBe(true)
  expect(actions.matches('.pane-title-actions')).toBe(true)
  expect(
    Array.from(actions.querySelectorAll(':scope > button'), (button) =>
      button.getAttribute('aria-label')
    )
  ).toEqual([
    'Hand off to agent',
    'View changed files',
    'Browse files',
    'Open terminal',
    'Split right',
    'Chat settings'
  ])
})

// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as motion from '@/hooks/theme/usePrefersReducedMotion'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { buildBotSidebarTree } from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotSidebarChatWorkers } from './BotSidebarChatWorkers'
import { chat, worker } from './bot-sidebar-entry-fixture'

function Workers({ count = 10 }: { count?: number }) {
  const finished = Array.from({ length: count }, (_, i) => worker(`run-${i}`, 'done'))
  const home = chat('home', 'Home Chat', 'home', { finished }, { tab: true })

  const [steps, setSteps] = useState(0)
  const view = buildBotSidebarTree<Worktree>({
    chats: [home],
    workspaces: [],
    workspaceChats: {},
    foldOf: () => 'open',
    stepsOf: () => steps,
    activeLineId: null
  }).chats[0]
  return (
    <TooltipProvider>
      <BotSidebarChatWorkers
        bot={makeTestBot()}
        view={view}
        lineageChildrenByParentIdentity={new Map()}
        notes={new Map()}
        onOpen={() => {}}
        onStep={(_, next) => setSteps(next)}
      />
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('keeps the same focused paging button between the first page and the reversible fold', () => {
  vi.useFakeTimers()
  render(<Workers />)
  const button = screen.getByText('Show 8 more workers')
  button.focus()
  fireEvent.click(button)
  expect(screen.getByText('Show fewer')).toBe(button)
  expect(document.activeElement).toBe(button)
  const extra = screen.getByText('run-9')
  expect(
    screen.getByText('run-1').compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(button.compareDocumentPosition(extra) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(button)
  expect(screen.getByText('Show 8 more workers')).toBe(button)
  expect(extra.closest('[inert]')).not.toBeNull()
  act(() => {
    vi.advanceTimersByTime(92)
  })
  fireEvent.click(button)
  act(() => {
    vi.advanceTimersByTime(250)
  })
  expect(screen.getByText('run-9')).toBe(extra)
  expect(extra.closest('[inert]')).toBeNull()
  fireEvent.click(button)
  act(() => {
    vi.advanceTimersByTime(250)
  })
  expect(screen.queryByText('run-9')).toBeNull()
  expect(document.activeElement).toBe(button)
})

it('removes additional workers immediately with reduced motion', () => {
  vi.spyOn(motion, 'readPrefersReducedMotion').mockReturnValue(true)
  render(<Workers />)
  const button = screen.getByText('Show 8 more workers')
  fireEvent.click(button)
  fireEvent.click(button)
  expect(screen.queryByText('run-9')).toBeNull()
})

it('hands secondary Show fewer focus back to Show more on an intermediate page', () => {
  vi.useFakeTimers()
  render(<Workers count={12} />)
  const first = screen.getByText('Show 8 more workers')
  fireEvent.click(first)
  const fewer = screen.getByText('Show fewer')
  expect(screen.getByText('Show 2 more workers')).toBe(first)
  fewer.focus()
  fireEvent.click(fewer)
  expect(document.activeElement).toBe(first)
  expect(screen.getByText('Show 8 more workers')).toBe(first)
  act(() => {
    vi.advanceTimersByTime(92)
  })
  fireEvent.click(first)
  expect(screen.getByText('Show 2 more workers')).toBe(first)
  fireEvent.click(first)
  expect(screen.getByText('Show fewer')).toBe(first)
  expect(screen.getByText('run-11')).toBeTruthy()
  expect(document.activeElement).toBe(first)
})

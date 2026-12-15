// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as workerOpen from '@/lib/open-orchestration-worker'
import { BOT, HEADLESS_WORKER } from './bot-task-destinations.test-fixture'
import { BotTaskDestinationButton } from './BotTaskDestinationButton'
const second = { ...HEADLESS_WORKER, key: 'two', title: 'Check storage', dispatchId: 'dispatch:2' }
const onOpen = vi.fn()
const view = (workers: (typeof HEADLESS_WORKER)[]) => (
  <TooltipProvider>
    <div>
      <button type="button" data-sidebar-task="title">
        Task
      </button>
      <BotTaskDestinationButton
        bot={BOT}
        taskTitle="Long task title"
        lines={[]}
        workers={workers}
        onOpen={onOpen}
      />
    </div>
  </TooltipProvider>
)
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  onOpen.mockClear()
})
it('reserves no slot for zero targets and opens a single worker directly', () => {
  const open = vi.spyOn(workerOpen, 'openOrchestrationWorker').mockImplementation(() => {})
  const { rerender } = render(view([]))
  expect(screen.getAllByRole('button')).toHaveLength(1)
  rerender(view([HEADLESS_WORKER]))
  expect(open).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Open worker Run server health check/ }))
  expect(open).toHaveBeenCalledOnce()
  expect(onOpen).toHaveBeenCalledOnce()
})
it('opens a keyboard menu and uses the selected dispatch', async () => {
  const open = vi.spyOn(workerOpen, 'openOrchestrationWorker').mockImplementation(() => {})
  render(view([HEADLESS_WORKER, second]))
  const trigger = screen.getByRole('button', {
    name: /Choose a destination for Long task title \(2\)/
  })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.keyDown(trigger, { key: 'Enter' })
  const item = await screen.findByRole('menuitem', { name: /Check storage/ })
  fireEvent.keyDown(item, { key: 'Enter' })
  await waitFor(() => expect(open).toHaveBeenCalledOnce())
  expect(open.mock.calls[0]?.[0].dispatchId).toBe(second.dispatchId)
  expect(onOpen).toHaveBeenCalledOnce()
})
it('closes on a removed destination and restores title focus without redirecting the selection', async () => {
  const { rerender } = render(view([HEADLESS_WORKER, second]))
  fireEvent.keyDown(screen.getByRole('button', { name: /Choose a destination/ }), {
    key: 'ArrowDown'
  })
  await screen.findByRole('menu')
  rerender(view([HEADLESS_WORKER]))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(document.activeElement).toBe(screen.getByText('Task'))
  expect(onOpen).not.toHaveBeenCalled()
})

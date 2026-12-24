// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BotSidebarNewMenu } from './BotSidebarNewMenu'

afterEach(cleanup)

it('leads with New bot, whose egg hatches while it is lit, and offers no cloud bot or copilot', async () => {
  const onNewBot = vi.fn()
  render(
    <TooltipProvider>
      <BotSidebarNewMenu open onOpenChange={() => {}} onNewBot={onNewBot} onImport={() => {}} />
    </TooltipProvider>
  )
  const rows = await screen.findAllByRole('menuitem')
  expect(rows.map((row) => row.textContent)).toEqual([
    'New botStart from scratch',
    'Browse templates',
    'From a link…',
    'Import from another app…'
  ])
  const egg = (): Element | null => rows[0].querySelector('svg')
  expect(egg()?.hasAttribute('data-hatched')).toBe(false)
  fireEvent.focus(rows[0])
  expect(egg()?.hasAttribute('data-hatched')).toBe(true)
  fireEvent.blur(rows[0])
  expect(egg()?.hasAttribute('data-hatched')).toBe(false)
  fireEvent.click(rows[0])
  expect(onNewBot).toHaveBeenCalledOnce()
})

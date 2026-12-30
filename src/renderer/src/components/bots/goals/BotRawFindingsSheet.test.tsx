// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { fixtureCos as cos } from '@/component-fixtures/fixture-bot-panel'
import * as hosts from '@/lib/bot-hosts'
import { BotRawFindingsSheet } from './BotRawFindingsSheet'
import { ciGoal, goalsNow, sampleFindings } from './bot-goals.test-fixture'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('offers Try again when signals fail to load, and shows them once the read answers', async () => {
  let answer: (value: unknown) => void = () => {}
  const call = vi
    .spyOn(hosts, 'callBotRpc')
    .mockRejectedValueOnce(new Error('bots.findings.list'))
    .mockReturnValueOnce(
      new Promise<unknown>((resolve) => {
        answer = resolve
      })
    )
  render(
    <TooltipProvider>
      <BotRawFindingsSheet bot={cos} goal={ciGoal} now={goalsNow} open onOpenChange={() => {}} />
    </TooltipProvider>
  )

  expect(await screen.findByText('Couldn’t load signals')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  // Trying again reads afresh, so the placeholder holds the place until it answers.
  expect(screen.getByRole('status', { name: 'Loading signals' })).toBeTruthy()

  answer({ findings: sampleFindings })
  expect(await screen.findByText(sampleFindings[0]!.summary)).toBeTruthy()
  expect(screen.queryByText('Couldn’t load signals')).toBeNull()
  expect(call).toHaveBeenCalledTimes(2)
})

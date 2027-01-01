// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { WorkerReportNote } from '../../../../../shared/bots/bot-worker-report-note'
import { NativeChatWorkerReportRow } from './NativeChatWorkerReportRow'

afterEach(cleanup)

const NOTE: WorkerReportNote = {
  messageId: 'msg_1',
  worker: 'Check the paper',
  agent: 'codex',
  outcome: 'finished',
  report: 'Two sections are **too long**.\n\n- Methods\n- Results',
  at: 1_700_000_000_000
}

it("names the worker and shows its report open, as Markdown, without the owner's click", () => {
  const { container } = render(
    <TooltipProvider>
      <NativeChatWorkerReportRow note={NOTE} />
    </TooltipProvider>
  )
  expect(container.textContent).toContain('Report from Check the paper · finished')
  expect(container.querySelector('strong')?.textContent).toBe('too long')
  expect([...container.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
    'Methods',
    'Results'
  ])
})

it('says when the worker could not finish', () => {
  const { container } = render(
    <TooltipProvider>
      <NativeChatWorkerReportRow note={{ ...NOTE, agent: 'later', outcome: 'couldNotFinish' }} />
    </TooltipProvider>
  )
  expect(container.textContent).toContain("Check the paper · couldn't finish")
})

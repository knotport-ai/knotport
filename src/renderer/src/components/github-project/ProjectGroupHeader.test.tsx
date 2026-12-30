// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  openTooltips,
  restPointerOn,
  stubLabelBox,
  takePointerOff
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import ProjectGroupHeader from './ProjectGroupHeader'

const LONG = 'Everything still waiting on the storage migration'
const SHORT = 'Ready'

beforeEach(() => {
  vi.useFakeTimers()
  stubLabelBox({ width: 200, lines: 1 })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}
const band = (label: string) => (): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${label}`) })

function draw(labels: string[], bandWidth?: number): void {
  render(
    <TooltipProvider>
      {labels.map((label) => (
        <ProjectGroupHeader
          key={label}
          group={{ key: label, label, rows: [], iteration: null }}
          groupFieldName="Status"
          expanded
          onToggle={() => {}}
          bandWidth={bandWidth}
        />
      ))}
    </TooltipProvider>
  )
}

describe('ProjectGroupHeader', () => {
  it('shows a label the table cut off from anywhere on its band', () => {
    draw([LONG])
    restPointerOn(band(LONG))
    wait(399)
    expect(openTooltips()).toEqual([])
    wait(1)
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
  })

  // A band that refused its tooltip used to leave the app thinking one was open, and every label after
  // it opened with no wait.
  it('leaves the next label its wait after a band whose label fits', () => {
    draw([SHORT, LONG])
    restPointerOn(band(SHORT))
    wait(2000)
    expect(openTooltips()).toEqual([])
    takePointerOff(band(SHORT)())
    restPointerOn(band(LONG))
    wait(399)
    expect(openTooltips()).toEqual([])
    wait(1)
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
  })

  it('has no tooltip in the roadmap, where the label is never cut off', () => {
    draw([LONG], 900)
    restPointerOn(band(LONG))
    wait(1000)
    expect(openTooltips()).toEqual([])
  })
})

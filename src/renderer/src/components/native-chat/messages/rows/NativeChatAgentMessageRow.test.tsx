// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  openTooltips,
  restPointerOn,
  stubLabelBox,
  takePointerOff
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatAgentMessageRow } from './NativeChatAgentMessageRow'

const LONG = 'The export queue holds two jobs that wait for the same lock'
const LONGER = 'Uploads that stall on a slow connection now stop after five tries'
const SHORT = 'Checks are green'

const openSender = vi.fn()
const sendNow = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  stubLabelBox({ width: 200, lines: 1 })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

function Row({
  preview,
  canOpen = true
}: {
  preview: string
  canOpen?: boolean
}): React.JSX.Element {
  return (
    <NativeChatAgentMessageRow
      icon={<svg />}
      kind={null}
      lead="Message from"
      names={() => (
        <button type="button" onClick={openSender}>
          Parser
        </button>
      )}
      spokenNames="Parser"
      preview={preview}
      more={canOpen}
      timestamp={null}
      action={
        <button type="button" onClick={sendNow}>
          Send now
        </button>
      }
      details={canOpen ? <p>{`All of: ${preview}`}</p> : null}
      disclosureKey={preview}
    />
  )
}

const row = (preview: string) => (): HTMLElement =>
  screen.getByRole('button', { name: `Message from Parser: ${preview}` })
const line = (preview: string) => (): HTMLElement =>
  screen.getByText(preview, { selector: '[data-slot="fade-text"]' })
const control = (name: string) => (): HTMLElement => screen.getByRole('button', { name })

describe('NativeChatAgentMessageRow', () => {
  it('shows a first line cut short whole from the row button that lies over it', () => {
    render(
      <TooltipProvider>
        <Row preview={LONG} />
        <Row preview={LONGER} />
      </TooltipProvider>
    )
    restPointerOn(row(LONG))
    wait(399)
    expect(openTooltips()).toEqual([])
    wait(1)
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
    takePointerOff(row(LONG)())
    restPointerOn(row(LONGER))
    expect(openTooltips()).toEqual([{ text: LONGER, state: 'instant-open' }])
  })

  it('never shows one for a first line that fits, by pointer or by keyboard', () => {
    render(<Row preview={SHORT} />, { wrapper: TooltipProvider })
    restPointerOn(row(SHORT))
    wait(2000)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => row(SHORT)().focus())
    wait(2000)
    expect(openTooltips()).toEqual([])
  })

  it.each([
    ['sender', 'Parser', openSender],
    ['action', 'Send now', sendNow]
  ])('leaves the %s button its own hover and its own click', (_part, name, pressed) => {
    render(<Row preview={LONG} />, { wrapper: TooltipProvider })
    expect(row(LONG)().contains(control(name)())).toBe(false)
    restPointerOn(control(name))
    wait(1000)
    expect(openTooltips()).toEqual([])
    fireEvent.click(control(name)())
    expect(pressed).toHaveBeenCalledOnce()
    expect(row(LONG)().getAttribute('aria-expanded')).toBe('false')
  })

  it('opens the message on a click, which takes the line and its tooltip away', () => {
    render(<Row preview={LONG} />, { wrapper: TooltipProvider })
    restPointerOn(row(LONG))
    wait(400)
    fireEvent.click(row(LONG)())
    expect(row(LONG)().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(`All of: ${LONG}`)).toBeTruthy()
    expect(openTooltips()).toEqual([])
    takePointerOff(row(LONG)())
    restPointerOn(row(LONG))
    wait(1000)
    expect(openTooltips()).toEqual([])
  })

  it('shows the line whole from the line itself when there is nothing to open', () => {
    render(<Row canOpen={false} preview={LONG} />, { wrapper: TooltipProvider })
    expect(screen.queryByRole('button', { name: /^Message from/ })).toBeNull()
    restPointerOn(line(LONG))
    wait(400)
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
  })
})

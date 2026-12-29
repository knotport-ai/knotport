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
import { NativeChatEventRow } from './NativeChatEventRow'

const LONG = 'Created automation for the weekly export queue check'
const LONGER = 'Created automation for the upload retry limit on slow links'
const SHORT = 'Paused automation'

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
const row = (label: string) => (): HTMLElement => screen.getByRole('button', { name: label })

function Row({
  label,
  children = label
}: {
  label: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <NativeChatEventRow
      icon={<svg />}
      label={label}
      disclosureKey={label}
      details={<p>{`Details of ${label}`}</p>}
    >
      {children}
    </NativeChatEventRow>
  )
}

/** Only this element runs past its box. */
function cutOnly(cut: HTMLElement): void {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this === cut ? 400 : 200
  })
}

describe('NativeChatEventRow with details to open', () => {
  it('shows no tooltip of any kind for words that fit', () => {
    render(<Row label={SHORT} />, { wrapper: TooltipProvider })
    restPointerOn(row(SHORT))
    wait(2000)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => row(SHORT)().focus())
    wait(2000)
    expect(openTooltips()).toEqual([])
    expect(document.querySelector('[title]')).toBeNull()
  })

  it('shows words cut short whole after the shared wait, and the next row at once', () => {
    render(
      <TooltipProvider>
        <Row label={LONG} />
        <Row label={LONGER} />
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
    // The browser's own tooltip would come up over this one.
    expect(document.querySelector('[title]')).toBeNull()
  })

  it('still opens its details once hovering has armed the tooltip', () => {
    render(<Row label={LONG} />, { wrapper: TooltipProvider })
    restPointerOn(row(LONG))
    wait(400)
    fireEvent.click(row(LONG)())
    expect(row(LONG)().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(`Details of ${LONG}`)).toBeTruthy()
  })

  it('shows the whole line when only a name inside it is cut short', () => {
    render(
      <Row label="Created automation · Weekly export check · Daily">
        Created automation · <strong>Weekly export check</strong> · Daily
      </Row>,
      { wrapper: TooltipProvider }
    )
    cutOnly(screen.getByText('Weekly export check'))
    restPointerOn(row('Created automation · Weekly export check · Daily'))
    wait(400)
    expect(openTooltips()).toEqual([
      { text: 'Created automation · Weekly export check · Daily', state: 'delayed-open' }
    ])
  })

  it('leaves a link inside it its own hover and its own click', () => {
    const openPlan = vi.fn()
    const label = 'Linked the weekly export plan to this chat for later'
    render(
      <Row label={label}>
        Linked the{' '}
        <a
          href="#plan"
          onClick={(event) => {
            event.preventDefault()
            openPlan()
          }}
        >
          weekly export plan
        </a>{' '}
        to this chat for later
      </Row>,
      { wrapper: TooltipProvider }
    )
    const link = (): HTMLElement => screen.getByRole('link', { name: 'weekly export plan' })
    expect(row(label)().contains(link())).toBe(false)
    restPointerOn(link)
    wait(1000)
    expect(openTooltips()).toEqual([])
    fireEvent.click(link())
    expect(openPlan).toHaveBeenCalledOnce()
    expect(row(label)().getAttribute('aria-expanded')).toBe('false')
    takePointerOff(link())
    restPointerOn(row(label))
    wait(400)
    expect(openTooltips()).toEqual([{ text: label, state: 'delayed-open' }])
  })
})

describe('NativeChatEventRow with nothing to open', () => {
  it('shows its words whole from the words themselves, only while they are cut short', () => {
    render(
      <TooltipProvider>
        <NativeChatEventRow icon={<svg />}>{LONG}</NativeChatEventRow>
        <NativeChatEventRow icon={<svg />}>{SHORT}</NativeChatEventRow>
      </TooltipProvider>
    )
    const words = (text: string) => (): HTMLElement =>
      screen.getByText(text, { selector: '[data-slot="fade-text"]' })
    expect(screen.queryByRole('button')).toBeNull()
    restPointerOn(words(SHORT))
    wait(1000)
    expect(openTooltips()).toEqual([])
    takePointerOff(words(SHORT)())
    restPointerOn(words(LONG))
    wait(400)
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
  })
})

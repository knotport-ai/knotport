// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FieldHintRow } from './field-hint-row'

const observed = new Set<() => void>()
let textHeight = 16

beforeEach(() => {
  textHeight = 16
  observed.clear()
  // The row gives a message one line of 16 px; `textHeight` is what the whole message would take.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(16)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => textHeight)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly measure: () => void
      constructor(measure: () => void) {
        this.measure = measure
      }
      observe(): void {
        observed.add(this.measure)
      }
      disconnect(): void {
        observed.delete(this.measure)
      }
    }
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const resize = (height: number): void =>
  act(() => {
    textHeight = height
    observed.forEach((measure) => measure())
  })

it('keeps its line and announces nothing while there is nothing to say', () => {
  const { container } = render(<FieldHintRow />)
  const row = container.querySelector<HTMLElement>('[data-slot="field-hint-row"]')
  expect(row?.className).toContain('min-h-[calc(var(--hint-lines)*1lh)]')
  expect(row?.style.getPropertyValue('--hint-lines')).toBe('1')
  expect(row?.childElementCount).toBe(0)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('shows an error over the description, which keeps its space but leaves the page for readers', () => {
  const { rerender } = render(<FieldHintRow description="Shown on your card." />)
  const description = screen.getByText('Shown on your card.')
  expect(description.inert).toBe(false)
  rerender(<FieldHintRow description="Shown on your card." error="Enter a name." />)
  const alert = screen.getByRole('alert')
  expect(alert.textContent).toBe('Enter a name.')
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByText('Shown on your card.')).toBe(description)
  expect(description.inert).toBe(true)
  expect(description.className).toContain('invisible')
  for (const line of [description, alert.parentElement ?? alert]) {
    expect(line.className).toContain('col-start-1 row-start-1')
  }
})

it('shows a warning without the alert role, and the error first when it has both', () => {
  const { rerender } = render(<FieldHintRow warning="Already in use." />)
  expect(screen.getByText('Already in use.')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  rerender(<FieldHintRow warning="Already in use." error="Too long." />)
  expect(screen.queryByText('Already in use.')).toBeNull()
  expect(screen.getByRole('alert').textContent).toBe('Too long.')
})

it('reserves the lines the caller asks for', () => {
  const { container } = render(<FieldHintRow lines={2} style={{ marginTop: 4 }} />)
  const row = container.querySelector<HTMLElement>('[data-slot="field-hint-row"]')
  expect(row?.style.getPropertyValue('--hint-lines')).toBe('2')
  expect(row?.style.marginTop).toBe('4px')
})

it('lets a message it has to cut be read in full, by keyboard and touch too', () => {
  textHeight = 48
  const { rerender } = render(<FieldHintRow error="A reason that takes three lines." />)
  const alert = screen.getByRole('alert')
  expect(alert.className).toContain('line-clamp-(--hint-lines)')
  const more = screen.getByRole('button', { name: 'Show more' })
  expect(more.getAttribute('aria-expanded')).toBe('false')
  expect(more.getAttribute('aria-controls')).toBe(alert.id)
  // The announcement is the message alone.
  expect(alert.contains(more)).toBe(false)
  fireEvent.click(more)
  expect(alert.className).not.toContain('line-clamp')
  // The same button, so focus stays on it.
  expect(screen.getByRole('button', { name: 'Show less' })).toBe(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  // The next message starts cut again.
  rerender(<FieldHintRow error="Another reason that takes three lines." />)
  expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy()
})

it('offers the rest only while the row is too narrow for it', () => {
  render(<FieldHintRow error="A reason." />)
  expect(screen.queryByRole('button')).toBeNull()
  resize(32)
  expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy()
  resize(16)
  expect(screen.queryByRole('button')).toBeNull()
})

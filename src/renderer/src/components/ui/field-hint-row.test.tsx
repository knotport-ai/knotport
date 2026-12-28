// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { FieldHintRow } from './field-hint-row'

afterEach(cleanup)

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
  expect(alert.title).toBe('Enter a name.')
  expect(screen.getByText('Shown on your card.')).toBe(description)
  expect(description.inert).toBe(true)
  expect(description.className).toContain('invisible')
  for (const line of [description, alert]) {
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
